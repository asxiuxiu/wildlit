import type { GenerateMedia, MediaProfile } from '@inkframe/shared';

export interface Frame { bytes:Buffer; mime:string }
export function dataUrl(frame: Frame) {
  return 'data:' + frame.mime + ';base64,' + frame.bytes.toString('base64');
}

export interface MediaInput {
  profile: MediaProfile;
  request: GenerateMedia;
  auth: Record<string,string>;
  signal: AbortSignal;
  frames: () => { first?:Frame; last?:Frame };
}
