import {
  sourceResolveRequests,
  type ResolveSourceFileRequest,
} from '../../adapters';
import { slashPath } from '../../adapters/sourceCorrelation/resolveSourceFile';
import type { SourceCorrelationModel } from '../../domain/types';

/**
 * One picker request per slash-normalized path across every model, mock models excluded.
 * A baseline pack and its other operator model can name one file with either separator.
 */
export function unionSourceResolveRequests(
  models: Array<SourceCorrelationModel | null | undefined>,
): ResolveSourceFileRequest[] {
  const seen = new Set<string>();
  const requests: ResolveSourceFileRequest[] = [];
  for (const model of models) {
    if (!model || model.mock) continue;
    for (const request of sourceResolveRequests(model)) {
      // Same slash-normalized key as `sourceResolveRequests`, so two models that
      // spell one file `/a/b` and `\a\b` request it once.
      const key = slashPath(request.fileName);
      if (seen.has(key)) continue;
      seen.add(key);
      requests.push(request);
    }
  }
  return requests;
}
