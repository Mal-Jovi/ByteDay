import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { afterEach, expect, it, vi } from "vitest";
import { WebCompanion } from "./WebCompanion";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const send = vi.mocked(invoke);
const off = { listening: false, port: 49381, error: null };

afterEach(() => {
  cleanup();
  send.mockReset();
  vi.useRealTimers();
});

it("starts only on request and disables controls until each change finishes", async () => {
  send.mockResolvedValueOnce(off);
  render(<WebCompanion />);
  const input = (await screen.findByLabelText("Port")) as HTMLInputElement;
  expect(input.value).toBe("49381");
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith("companion_status", undefined);

  fireEvent.change(input, { target: { value: "50111" } });
  const start = screen.getByText("Start preview") as HTMLButtonElement;
  send.mockResolvedValueOnce({ ...off, listening: true, port: 50111 });
  fireEvent.click(start);
  expect(start.disabled && input.disabled).toBe(true);
  expect(screen.getByRole("status").textContent).toBe("Starting…");
  expect(send).toHaveBeenLastCalledWith("companion_start", { port: 50111 });
  await screen.findByDisplayValue("http://127.0.0.1:50111/");
  send.mockResolvedValueOnce({ ...off, port: 50111 });
  fireEvent.click(screen.getByText("Stop preview"));
  expect(screen.getByRole("status").textContent).toBe("Stopping…");
  await screen.findByDisplayValue("50111");
  expect(send).toHaveBeenLastCalledWith("companion_stop", undefined);
});

it("shows a failed bind without changing the chosen port", async () => {
  send
    .mockResolvedValueOnce(off)
    .mockResolvedValueOnce({ ...off, error: "Port in use" });
  render(<WebCompanion />);
  fireEvent.click(await screen.findByText("Start preview"));
  expect((await screen.findByRole("alert")).textContent).toBe("Port in use");
  expect((screen.getByLabelText("Port") as HTMLInputElement).disabled).toBe(
    false,
  );
  expect(screen.queryByLabelText("Local address")).toBeNull();
});

it("reconciles a listener stopped by a workspace change", async () => {
  vi.useFakeTimers();
  send
    .mockResolvedValueOnce({ ...off, listening: true })
    .mockResolvedValueOnce(off);
  await act(async () => {
    render(<WebCompanion />);
  });
  expect(screen.getByLabelText("Local address")).toBeTruthy();
  await act(async () => vi.advanceTimersByTimeAsync(2000));
  expect(screen.getByRole("status").textContent).toBe("Off");
});

const request = {
  id: "request-id",
  label: "Phone",
  requested: 123456,
  expires: 123576,
  code: "012345",
  role: null,
  last: null,
};
const access = {
  origin: "https://desktop.example.ts.net",
  size: 29,
  modules: "M4 4h1v1h-1z",
  browsers: [request],
};

it("only shows the private QR after a successful bind and defaults each request to view only", async () => {
  send
    .mockResolvedValueOnce(off)
    .mockResolvedValueOnce({ ...off, error: "Port unavailable" })
    .mockResolvedValueOnce({ ...off, listening: true, access })
    .mockResolvedValueOnce({
      ...off,
      listening: true,
      access: { ...access, browsers: [{ ...request, role: "full" }] },
    });
  render(<WebCompanion />);
  const input = await screen.findByLabelText(/Private HTTPS/);
  fireEvent.change(input, { target: { value: access.origin } });
  fireEvent.click(screen.getByText("Start pairing"));
  await screen.findByText("Port unavailable");
  expect(screen.queryByRole("img")).toBeNull();
  fireEvent.click(screen.getByText("Start pairing"));
  await screen.findByText(request.code);
  expect(send).toHaveBeenLastCalledWith("companion_start", {
    port: off.port,
    origin: access.origin,
  });
  expect(screen.getByRole("img", { name: /QR code/ })).toBeTruthy();
  const select = screen.getByLabelText("Access") as HTMLSelectElement;
  expect(select.value).toBe("view");
  fireEvent.change(select, { target: { value: "full" } });
  fireEvent.click(screen.getByText("Approve"));
  await screen.findByText("Cancel approval");
  expect(send).toHaveBeenLastCalledWith("companion_decide", {
    decision: { action: "approve", id: request.id, role: "full" },
  });
});

it("denies pending requests and revokes connected browsers by their native IDs", async () => {
  const connected = {
    ...request,
    id: "active",
    code: null,
    role: "view",
    last: 123555,
  };
  const status = (browsers: unknown[]) => ({
    ...off,
    listening: true,
    access: { ...access, browsers },
  });
  send
    .mockResolvedValueOnce(status([request, connected]))
    .mockResolvedValueOnce(status([connected]))
    .mockResolvedValueOnce(status([]));
  render(<WebCompanion />);
  fireEvent.click(await screen.findByText("Deny"));
  expect(send).toHaveBeenLastCalledWith("companion_decide", {
    decision: { action: "deny", id: request.id },
  });
  await screen.findByText("Access requests · 0");
  fireEvent.click(screen.getByText("Revoke access"));
  expect(send).toHaveBeenLastCalledWith("companion_decide", {
    decision: { action: "revoke", id: connected.id },
  });
  await act(async () => {});
  expect(screen.queryByText("Revoke all access")).toBeNull();
});

it.each(["opened", "expired"])(
  "dispatches a desktop action only for a matching accepted ticket (%s)",
  async (state) => {
    const status = (stage: string) => ({
      ...off,
      listening: true,
      access: {
        ...access,
        browsers: [
          {
            ...request,
            role: "full",
            code: null,
            request:
              stage === "expired"
                ? null
                : { ticket: "one", operation: "backup", state: stage },
          },
        ],
      },
    });
    const native = vi.fn().mockResolvedValue(true);
    send
      .mockResolvedValueOnce(status("pending"))
      .mockResolvedValueOnce(status(state))
      .mockResolvedValueOnce(status("finished"));
    render(<WebCompanion onRequest={native} />);
    const button = await screen.findByText("Allow · SQLite backup");
    expect(native).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(button));
    if (state === "opened") {
      expect(native).toHaveBeenCalledWith("backup");
      expect(send).toHaveBeenLastCalledWith("companion_decide", {
        decision: {
          id: request.id,
          ticket: "one",
          action: "respond",
          state: "finished",
        },
      });
    } else expect(native).not.toHaveBeenCalled();
  },
);

it("keeps built-in hosting off until requested and can stop during login", async () => {
  const idle = { ...off, builtin: true };
  const login = { ...idle, listening: true, connecting: true, login: true };
  send
    .mockResolvedValueOnce(idle)
    .mockResolvedValueOnce(login)
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce(idle);
  render(<WebCompanion />);
  const start = await screen.findByText("Start hosting");
  expect(send).toHaveBeenCalledTimes(1);
  expect(screen.queryByLabelText("Port")).toBeNull();
  expect(screen.queryByLabelText(/Private HTTPS/)).toBeNull();
  expect(screen.queryByText(/Starting private hosting/)).toBeNull();
  fireEvent.click(start);
  expect(screen.getByText(/Starting private hosting/)).toBeTruthy();
  const signIn = await screen.findByText("Sign in to Tailscale");
  expect(screen.getByText("Sign-in required")).toBeTruthy();
  expect(screen.queryByText(/Starting private hosting/)).toBeNull();
  expect(screen.queryByRole("img")).toBeNull();
  fireEvent.click(signIn);
  expect(send).toHaveBeenLastCalledWith("companion_login");
  fireEvent.click(screen.getByText("Stop hosting"));
  await screen.findByText("Start hosting");
  expect(screen.queryByText("Sign-in required")).toBeNull();
  expect(send).toHaveBeenLastCalledWith("companion_stop", undefined);
});

it("removes the QR placeholder if the helper fails to start", async () => {
  send
    .mockResolvedValueOnce({ ...off, builtin: true })
    .mockRejectedValueOnce("Helper unavailable");
  render(<WebCompanion />);
  fireEvent.click(await screen.findByText("Start hosting"));
  expect(screen.getByText(/Starting private hosting/)).toBeTruthy();
  expect((await screen.findByRole("alert")).textContent).toBe(
    "Helper unavailable",
  );
  expect(screen.queryByText(/Starting private hosting/)).toBeNull();
  expect(screen.queryByRole("img")).toBeNull();
});

it("presents the QR only after the built-in node is ready and clears it on failure", async () => {
  vi.useFakeTimers();
  const busy = { ...off, builtin: true, listening: true };
  send
    .mockResolvedValueOnce({ ...busy, connecting: true })
    .mockResolvedValueOnce({ ...busy, access })
    .mockResolvedValueOnce({ ...off, builtin: true, error: "Disconnected" });
  await act(async () => {
    render(<WebCompanion />);
  });
  expect(screen.getByText(/Starting private hosting/)).toBeTruthy();
  expect(screen.queryByRole("img")).toBeNull();
  await act(async () => vi.advanceTimersByTimeAsync(2000));
  expect(screen.queryByText(/Starting private hosting/)).toBeNull();
  expect(screen.getByRole("img", { name: /QR code/ })).toBeTruthy();
  await act(async () => vi.advanceTimersByTimeAsync(2000));
  expect(screen.queryByRole("img")).toBeNull();
  expect(screen.getByRole("alert").textContent).toBe("Disconnected");
});
