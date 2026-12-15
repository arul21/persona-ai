export interface StoppableVideoTrack {
  stop(): void;
}

export interface CameraTrackSource {
  getTracks(): StoppableVideoTrack[];
}

export function stopCameraTracks(stream: CameraTrackSource | null): void {
  if (!stream) return;
  for (const track of stream.getTracks()) track.stop();
}
