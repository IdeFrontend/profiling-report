import type { SourceCorrelationModel, SourceFileModel } from '../src/domain/types';
import { missingSourceEmbedText } from '../src/adapters/sourceCorrelation/resolveSourceFile';

/**
 * Demo-only source manifest: `data/gelu.npu-rep` carries no SourceFiles rows, so
 * the playground fakes the paths a real pack would embed. Text stays a
 * missing-source placeholder until the operator picks the repo root folder.
 */
export const GELU_SOURCE_PATHS = [
  'data/scripts/unpack_rep.py',
  'data/build_sample_rep.py',
  'data/gelu.README.md',
] as const;

function placeholderFile(path: string): SourceFileModel {
  const id = path.slice(path.lastIndexOf('/') + 1);
  return {
    id,
    path,
    language: 'text',
    text: missingSourceEmbedText(path, 1),
    metricsColumns: [],
    lines: [],
    lineCount: 1,
  };
}

export function geluSourceCorrelation(): SourceCorrelationModel {
  return {
    files: GELU_SOURCE_PATHS.map(placeholderFile),
    assembly: {
      id: 'asm',
      path: 'gelu.asc',
      language: 'text',
      text: '',
      metricsColumns: [],
      lines: [],
    },
    asmToSource: new Map(),
    navigateBy: [],
    mock: false,
  };
}
