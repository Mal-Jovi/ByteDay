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
