import { act, cleanup, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import VoiceWaveform from "./VoiceWaveform";

describe("live voice waveform", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("keeps analysis working through Strict Mode effect replay and disconnects on unmount", async () => {
    let frameId = 0;
    let nextFrame: FrameRequestCallback | undefined;
    const requestAnimationFrame = vi.fn((callback: FrameRequestCallback) => {
      nextFrame = callback;
      frameId += 1;
      return frameId;
    });
    const cancelAnimationFrame = vi.fn();
    const getByteTimeDomainData = vi.fn((samples: Uint8Array) => {
      samples.fill(128);
      samples[0] = 255;
    });
    const analyser = {
      fftSize: 2048,
      smoothingTimeConstant: 0,
      getByteTimeDomainData,
    };
    const source = { connect: vi.fn(), disconnect: vi.fn() };
    const close = vi.fn().mockResolvedValue(undefined);
    class MockAudioContext {
      state = "running";

      createMediaStreamSource() {
        return source as unknown as MediaStreamAudioSourceNode;
      }

      createAnalyser() {
        return analyser as unknown as AnalyserNode;
      }

      addEventListener = vi.fn();
      removeEventListener = vi.fn();
      close = close;
    }

    vi.stubGlobal("requestAnimationFrame", requestAnimationFrame);
    vi.stubGlobal("cancelAnimationFrame", cancelAnimationFrame);

    const stream = {} as MediaStream;
    const audioContext = new MockAudioContext() as unknown as AudioContext;
    const view = render(
      <StrictMode>
        <VoiceWaveform stream={stream} audioContext={audioContext} />
      </StrictMode>,
    );
    expect(screen.getByRole("img", { name: "Live microphone audio waveform" })).toBeInTheDocument();
    expect(view.container.querySelectorAll("[data-wave-bar]")).toHaveLength(28);

    await act(async () => {
      nextFrame?.(100);
    });

    const bars = [...view.container.querySelectorAll<HTMLElement>("[data-wave-bar]")];
    expect(bars.some((bar) => bar.style.height === "38px")).toBe(true);
    expect(screen.getByRole("status")).toHaveTextContent("Microphone audio detected.");

    view.unmount();
    expect(source.connect).toHaveBeenCalledTimes(2);
    expect(source.disconnect).toHaveBeenCalledTimes(2);
    expect(audioContext.removeEventListener).toHaveBeenCalledTimes(2);
    expect(close).not.toHaveBeenCalled();
    expect(cancelAnimationFrame).toHaveBeenCalledTimes(2);
  });
});
