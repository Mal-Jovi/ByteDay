// ByteDay's dedicated private node. Only the native host speaks the pipe protocol.
package main

import (
	"bufio"
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"tailscale.com/tsnet"
)

type config struct {
	Dir    string
	Port   uint16
	Client string
	Server string
}

func (c config) address() string {
	return net.JoinHostPort("127.0.0.1", strconv.Itoa(int(c.Port)))
}

// Prove both ends belong to this launch before forwarding HTTP. In particular,
// never send browser credentials to another app which reuses a released port.
func (c config) dial(ctx context.Context, network, address string) (net.Conn, error) {
	if address != c.address() {
		return nil, errors.New("unexpected destination")
	}
	conn, err := (&net.Dialer{Timeout: 3 * time.Second}).DialContext(ctx, "tcp4", address)
	if err != nil {
		return nil, err
	}
	conn.SetDeadline(time.Now().Add(3 * time.Second))
	reply := make([]byte, len(c.Server))
	if _, err = io.WriteString(conn, c.Client); err == nil {
		_, err = io.ReadFull(conn, reply)
	}
	if err != nil || subtle.ConstantTimeCompare(reply, []byte(c.Server)) != 1 {
		conn.Close()
		return nil, errors.New("desktop unavailable")
	}
	conn.SetDeadline(time.Time{})
	return conn, nil
}

func handler(ctx context.Context, name string, c config, transport http.RoundTripper) http.Handler {
	proxy := &httputil.ReverseProxy{
		Transport: transport,
		Rewrite: func(p *httputil.ProxyRequest) {
			p.Out.URL.Scheme = "http"
			p.Out.URL.Host = c.address()
			p.Out.Host = name
			p.Out.Header.Del("Proxy-Authorization")
		},
		ErrorLog: log.New(io.Discard, "", 0),
		ErrorHandler: func(w http.ResponseWriter, _ *http.Request, _ error) {
			http.Error(w, "Desktop unavailable", http.StatusServiceUnavailable)
		},
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		switch {
		case ctx.Err() != nil:
			http.Error(w, "Stopped", 503)
		case r.Host != name || r.TLS == nil || !strings.EqualFold(r.TLS.ServerName, name) ||
			r.URL.IsAbs() || !strings.HasPrefix(r.URL.Path, "/") || strings.HasPrefix(r.URL.Path, "//"):
			http.Error(w, "Unexpected host", 421)
		case (r.Method != "GET" && r.Method != "HEAD" && r.Method != "POST") || r.Header.Get("Upgrade") != "":
			http.Error(w, "Unsupported request", 405)
		default:
			origins := r.Header.Values("Origin")
			if len(origins) > 1 || (len(origins) == 1 && origins[0] != "https://"+name) ||
				(r.Method == "POST" && len(origins) != 1) {
				http.Error(w, "Unexpected origin", 403)
				return
			}
			r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
			proxy.ServeHTTP(w, r)
		}
	})
}

func report(kind, value string) {
	_ = json.NewEncoder(os.Stdout).Encode(map[string]string{"kind": kind, "value": value})
}

func host(ctx context.Context, c config) string {
	if !filepath.IsAbs(c.Dir) || c.Port == 0 || len(c.Client) != 32 || len(c.Server) != 32 || c.Client == c.Server {
		return "config"
	}
	if os.MkdirAll(c.Dir, 0700) != nil {
		return "state"
	}
	// The node key persists in this app profile, never in planner exports or sync.
	node := &tsnet.Server{Dir: c.Dir, Hostname: "byteday", UserLogf: func(string, ...any) {}}
	if err := node.Start(); err != nil {
		return "state"
	}
	defer node.Close()
	lc, err := node.LocalClient()
	if err != nil {
		return "connect"
	}
	login, cancel := context.WithTimeout(ctx, 10*time.Minute)
	defer cancel()
	pollDone := make(chan struct{})
	go func() {
		defer close(pollDone)
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		last := ""
		for {
			select {
			case <-login.Done():
				return
			case <-ticker.C:
				if s, e := lc.StatusWithoutPeers(login); e == nil && s.AuthURL != "" && s.AuthURL != last {
					last = s.AuthURL
					report("login", last)
				}
			}
		}
	}()
	st, err := node.Up(login)
	cancel()
	<-pollDone
	if err != nil || st.Self == nil {
		return "connect"
	}
	name := strings.TrimSuffix(strings.ToLower(st.Self.DNSName), ".")
	if !strings.HasSuffix(name, ".ts.net") || st.CurrentTailnet == nil ||
		!st.CurrentTailnet.MagicDNSEnabled || len(st.CertDomains) == 0 {
		return "https"
	}
	report("certificate", "")
	cert, finish := context.WithTimeout(ctx, 2*time.Minute)
	_, _, err = lc.CertPair(cert, name)
	finish()
	if err != nil {
		return "certificate"
	}
	ln, err := node.ListenTLS("tcp", ":443")
	if err != nil {
		return "https"
	}
	defer ln.Close()
	transport := &http.Transport{DialContext: c.dial, DisableKeepAlives: true, DisableCompression: true, ResponseHeaderTimeout: 8 * time.Second}
	srv := &http.Server{
		Handler: handler(ctx, name, c, transport), ReadHeaderTimeout: 8 * time.Second,
		ReadTimeout: 25 * time.Second, WriteTimeout: 45 * time.Second, IdleTimeout: 20 * time.Second,
		MaxHeaderBytes: 32768, ErrorLog: log.New(io.Discard, "", 0),
	}
	defer srv.Close()
	done := make(chan struct{})
	go func() {
		_ = srv.Serve(ln)
		close(done)
	}()
	report("ready", "https://"+name)
	select {
	case <-ctx.Done():
		return ""
	case <-done:
		return "serve"
	}
}

// A single startup line is followed by EOF on stop, app exit or parent death.
// Stop even if tsnet is blocked waiting for interactive login or a certificate.
func supervise(input io.Reader, run func(context.Context, config) string) string {
	in := bufio.NewReaderSize(input, 16*1024)
	line, err := in.ReadSlice('\n')
	var c config
	if err != nil || json.Unmarshal(line, &c) != nil {
		return "config"
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go func() {
		_, _ = in.ReadByte()
		cancel()
	}()
	result := make(chan string, 1)
	go func() { result <- run(ctx, c) }()
	select {
	case reason := <-result:
		return reason
	case <-ctx.Done():
		select {
		case <-result:
		case <-time.After(2 * time.Second):
		}
		return ""
	}
}

func main() {
	log.SetOutput(io.Discard)
	if reason := supervise(os.Stdin, host); reason != "" {
		report("error", reason)
		os.Exit(1)
	}
}

