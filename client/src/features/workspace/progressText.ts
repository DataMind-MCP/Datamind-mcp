import type { ProgressFrame } from '../../api/schemas/stream';

/** Human text for an observable progress stage (the only stages the Host sends, D11). */
export function progressText(frame: Pick<ProgressFrame, 'stage' | 'step' | 'tools'>): string {
  switch (frame.stage) {
    case 'started':
      return 'Question accepted';
    case 'tools_discovered':
      return frame.tools && frame.tools.length > 0
        ? `Tools available: ${frame.tools.join(', ')}`
        : 'Tools discovered';
    case 'thinking':
      return frame.step === undefined
        ? 'Choosing the next step'
        : `Step ${String(frame.step)}: choosing the next tool`;
    case 'answering':
      return frame.step === undefined
        ? 'Writing the answer'
        : `Step ${String(frame.step)}: writing the answer`;
  }
}
