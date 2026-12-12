import { useEffect, useState } from "react";

const BAR_COUNT = 28;
const BASELINE = 0.12;

interface VoiceWaveformProps {
  stream: MediaStream;
  audioContext: AudioContext;
}

export default function VoiceWaveform({ stream, audioContext }: VoiceWaveformProps) {
  const [levels, setLevels] = useState<number[]>(() => Array(BAR_COUNT).fill(BASELINE));
  const [audioState, setAudioState] = useState(audioContext.state);
  const [signalDetected, setSignalDetected] = useState(false);
  const [analysisError, setAnalysisError] = useState(false);

  useEffect(() => {
    let source: MediaStreamAudioSourceNode;
    let analyser: AnalyserNode;
    try {
      source = audioContext.createMediaStreamSource(stream);
      analyser = audioContext.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.75;
      source.connect(analyser);
    } catch (error) {
      console.error("Could not initialize the live voice waveform.", error);
      setAnalysisError(true);
      void audioContext.close().catch((closeError: unknown) => {
        console.error("Could not close the live voice waveform audio context.", closeError);
      });
      return;
    }

    const samples = new Uint8Array(analyser.fftSize);
    let frameId = 0;
    let lastUpdate = 0;
    let stopped = false;
    const handleStateChange = () => setAudioState(audioContext.state);
    audioContext.addEventListener("statechange", handleStateChange);

    function draw(timestamp: number) {
      analyser.getByteTimeDomainData(samples);
      if (timestamp - lastUpdate >= 50) {
        lastUpdate = timestamp;
        let overallPeak = 0;
        const nextLevels = Array.from({ length: BAR_COUNT }, (_, index) => {
          const start = Math.floor(index * samples.length / BAR_COUNT);
          const end = Math.floor((index + 1) * samples.length / BAR_COUNT);
          let peak = 0;
          for (let sampleIndex = start; sampleIndex < end; sampleIndex += 1) {
            peak = Math.max(peak, Math.abs(samples[sampleIndex] - 128) / 128);
          }
          overallPeak = Math.max(overallPeak, peak);
          return Math.min(1, Math.max(BASELINE, peak * 3.5));
        });
        setLevels(nextLevels);
        setSignalDetected(overallPeak > 0.015);
      }
      if (!stopped) frameId = window.requestAnimationFrame(draw);
    }

    frameId = window.requestAnimationFrame(draw);
    if (audioContext.state === "suspended") {
      void audioContext.resume().then(() => setAudioState(audioContext.state), (error: unknown) => {
        console.error("Could not resume audio analysis for the live voice waveform.", error);
      });
    }

    return () => {
      stopped = true;
      window.cancelAnimationFrame(frameId);
      source.disconnect();
      audioContext.removeEventListener("statechange", handleStateChange);
    };
  }, [audioContext, stream]);

  return (
    <div className="voice-waveform-container">
      <div className="voice-waveform" role="img" aria-label="Live microphone audio waveform">
        {levels.map((level, index) => (
          <span
            className="voice-waveform-bar"
            data-wave-bar
            key={index}
            style={{ height: `${Math.max(4, level * 38)}px` }}
          />
        ))}
      </div>
      <span className="voice-waveform-status" role="status" aria-live="polite">
        {analysisError
          ? "Live audio levels are unavailable."
          : audioState === "suspended"
            ? "Audio analysis is paused."
            : signalDetected
              ? "Microphone audio detected."
              : "Waiting for microphone audio…"}
      </span>
    </div>
  );
}
