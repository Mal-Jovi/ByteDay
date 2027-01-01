package main

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestOwnerEOF(t *testing.T) {
	in, out := io.Pipe()
	defer in.Close()
	started := make(chan struct{})
	stopped := make(chan string, 1)
	go func() {
		stopped <- supervise(in, func(ctx context.Context, c config) string {
			close(started)
			<-ctx.Done()
			return ""
		})
	}()
	if err := json.NewEncoder(out).Encode(config{Port: 1234}); err != nil {
		t.Fatal(err)
	}
	<-started
	out.Close()
	select {
	case <-stopped:
	case <-time.After(time.Second):
		t.Fatal("parent EOF did not cancel startup")
	}
}

func TestLoopbackBinding(t *testing.T) {
	for _, valid := range []bool{true, false} {
		ln, err := net.Listen("tcp4", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		c := config{Port: uint16(ln.Addr().(*net.TCPAddr).Port), Client: "client", Server: "server"}
		go func() {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			defer conn.Close()
			conn.SetDeadline(time.Now().Add(time.Second))
			b := make([]byte, 6)
			if _, err := io.ReadFull(conn, b); err == nil && string(b) == c.Client {
				if valid {
					io.WriteString(conn, c.Server)
				} else {
					io.WriteString(conn, "wrong!")
				}
			}
		}()
		conn, err := c.dial(context.Background(), "tcp", c.address())
		ln.Close()
		if conn != nil {
			conn.Close()
		}
		if (err == nil) != valid {
			t.Fatal("unexpected loopback handshake", err)
		}
	}
}

type roundTrip func(*http.Request) (*http.Response, error)

func (f roundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestProxy(t *testing.T) {
	const name = "device.example.ts.net"
	const origin = "https://" + name
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	calls := 0
	c := config{Port: 45678}
	h := handler(ctx, name, c, roundTrip(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.Host != name || r.URL.Host != c.address() || r.Header.Get("Origin") != origin ||
			r.Header.Get("X-ByteDay") != "1" || r.Header.Get("Cookie") != "test=synthetic" || r.Header.Get("X-Forwarded-Host") != "" {
			t.Fatal("incorrect routing or header handling")
		}
		return &http.Response{StatusCode: 200, Header: http.Header{"Set-Cookie": {"test=synthetic; Secure; HttpOnly"}}, Body: io.NopCloser(strings.NewReader("ok"))}, nil
	}))
	send := func(host, from string, trusted bool) int {
		r := httptest.NewRequest("POST", "/api/v1/test", strings.NewReader("{}"))
		r.Host = host
		if trusted {
			r.TLS = &tls.ConnectionState{ServerName: name}
		}
		if from != "" {
			r.Header.Set("Origin", from)
		}
		r.Header.Set("Cookie", "test=synthetic")
		r.Header.Set("X-ByteDay", "1")
		r.Header.Set("X-Forwarded-Host", "example.invalid")
		out := httptest.NewRecorder()
		h.ServeHTTP(out, r)
		if out.Code == 200 && !strings.Contains(out.Header().Get("Set-Cookie"), "Secure") {
			t.Fatal("cookie lost")
		}
		return out.Code
	}
	if send(name, origin, true) != 200 || send("wrong", origin, true) != 421 ||
		send(name, "https://wrong", true) != 403 || send(name, "", true) != 403 || send(name, origin, false) != 421 {
		t.Fatal("origin checks failed")
	}
	cancel()
	if send(name, origin, true) != 503 || calls != 1 {
		t.Fatal("forwarded after stop")
	}
}

