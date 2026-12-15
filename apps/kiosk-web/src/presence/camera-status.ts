export type CameraStatus =
  | 'stopped'
  | 'requesting'
  | 'running'
  | 'permission-denied'
  | 'unavailable'
  | 'error';

export function cameraStatusFromError(error: unknown): CameraStatus {
  if (!(error instanceof Error)) return 'error';
  if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
    return 'permission-denied';
  }
  if (
    error.name === 'NotFoundError' ||
    error.name === 'NotReadableError' ||
    error.name === 'OverconstrainedError'
  ) {
    return 'unavailable';
  }
  return 'error';
}

export function cameraErrorMessage(status: CameraStatus): string | null {
  switch (status) {
    case 'permission-denied':
      return 'Izin kamera ditolak. Aktifkan izin kamera di browser lalu coba lagi.';
    case 'unavailable':
      return 'Kamera tidak tersedia atau sedang digunakan aplikasi lain.';
    case 'error':
      return 'Kamera tidak dapat dimulai. Periksa perangkat dan koneksi aman halaman.';
    default:
      return null;
  }
}
