// Portado de Metrica Nexus: core/models/capture.model.ts
export { CaptureSourceType, CaptureVideoEncodingMode };
enum CaptureVideoEncodingMode {
  Automatic = 'automatic',
  Manual = 'manual',
}
enum CaptureSourceType {
  Device = 'device',
  Streaming = 'streaming',
  Server = 'server',
  Coding = 'coding',
}
