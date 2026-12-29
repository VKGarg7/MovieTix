import React, { useEffect, useRef, useState } from "react";
import { MicIcon, SquareIcon } from "lucide-react";
import toast from "react-hot-toast";

const MAX_RECORDING_SECONDS = 15;
const MAX_AUDIO_BYTES = 8 * 1024 * 1024;
const SUPPORTED_MIME_TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];

const VoiceReviewRecorder = ({ recorded, disabled, onRecorded }) => {
  const [recording, setRecording] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const recorderRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);
  const timeoutRef = useRef(null);
  const intervalRef = useRef(null);
  const startedAtRef = useRef(0);

  const stopTracks = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  };

  const stopRecording = () => {
    window.clearTimeout(timeoutRef.current);
    window.clearInterval(intervalRef.current);
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  };

  useEffect(() => () => {
    window.clearTimeout(timeoutRef.current);
    window.clearInterval(intervalRef.current);
    if (recorderRef.current?.state === "recording") {
      recorderRef.current.onstop = null;
      recorderRef.current.stop();
    }
    stopTracks();
  }, []);

  const startRecording = async () => {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      toast.error("Voice recording is not supported by this browser");
      return;
    }

    onRecorded(null, 0);
    setElapsedSeconds(0);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mimeType = typeof MediaRecorder.isTypeSupported === "function"
        ? SUPPORTED_MIME_TYPES.find((type) => MediaRecorder.isTypeSupported(type))
        : undefined;
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      const actualMimeType = recorder.mimeType.split(";")[0].toLowerCase();
      if (!["audio/webm", "audio/mp4"].includes(actualMimeType)) {
        stopTracks();
        toast.error("This browser does not support a compatible voice-note format");
        return;
      }

      chunksRef.current = [];
      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const duration = Math.min(
          MAX_RECORDING_SECONDS,
          Math.ceil((Date.now() - startedAtRef.current) / 1000)
        );
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType });
        chunksRef.current = [];
        setRecording(false);
        setElapsedSeconds(duration);
        stopTracks();

        if (!blob.size) {
          toast.error("No audio was recorded. Please try again");
        } else if (blob.size > MAX_AUDIO_BYTES) {
          toast.error("Voice notes must be 8 MB or smaller");
        } else {
          onRecorded(blob, duration);
        }
      };

      startedAtRef.current = Date.now();
      recorder.start();
      setRecording(true);
      intervalRef.current = window.setInterval(() => {
        setElapsedSeconds(Math.min(MAX_RECORDING_SECONDS, Math.floor((Date.now() - startedAtRef.current) / 1000)));
      }, 250);
      timeoutRef.current = window.setTimeout(stopRecording, MAX_RECORDING_SECONDS * 1000);
    } catch (error) {
      stopTracks();
      toast.error(error.name === "NotAllowedError"
        ? "Allow microphone access to record a voice review"
        : "Unable to start voice recording");
    }
  };

  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium">Voice note · up to 15 seconds</p>
          <p className="text-xs text-gray-500 mt-1">
            {recording
              ? `Recording ${elapsedSeconds}/${MAX_RECORDING_SECONDS}s`
              : recorded ? "Recording ready to submit" : "Your clip will be transcribed automatically"}
          </p>
        </div>
        <button
          type="button"
          onClick={recording ? stopRecording : startRecording}
          disabled={disabled}
          className="flex items-center gap-2 rounded-full border border-white/10 px-4 py-2 text-xs font-medium text-white hover:bg-white/10 disabled:opacity-50 cursor-pointer"
        >
          {recording ? <SquareIcon className="w-3.5 h-3.5" /> : <MicIcon className="w-3.5 h-3.5" />}
          {recording ? "Stop recording" : recorded ? "Record again" : "Start recording"}
        </button>
      </div>
      {recording && (
        <div className="h-1 rounded-full bg-white/10 mt-4 overflow-hidden">
          <div
            className="h-full bg-primary transition-[width]"
            style={{ width: `${(elapsedSeconds / MAX_RECORDING_SECONDS) * 100}%` }}
          />
        </div>
      )}
    </div>
  );
};

export default VoiceReviewRecorder;
