import { element } from './ui.ts';
import { MAX_FILE, object, readDocument, photoHash, type Document } from './document.ts';
import { parseExchange, type Exchange } from './exchange.ts';
import { slotLabel } from './condition-changes.ts';

export function verificationKind(message: string): 'match' | 'edited' | 'pending' | 'neutral' {
  return message.startsWith('Matches the record on chain')
    ? 'match'
    : message.startsWith('Edited:')
      ? 'edited'
      : message === 'Not on chain yet'
        ? 'pending'
        : 'neutral';
}
export function showVerificationResult(target: HTMLElement, message: string): void {
  const kind = verificationKind(message);
  target.className = `verification-result result-${kind}`;
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(icon.namespaceURI, 'path');
  path.setAttribute(
    'd',
    {
      match: 'M4 12l5 5L20 6',
      edited: 'M12 3L2 21h20L12 3zM12 9v5m0 3v1',
      pending: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 7v5l3 2',
      neutral: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 11v6m0-10v1',
    }[kind],
  );
  icon.append(path);
  target.replaceChildren(icon, element('strong', message));
}
export function friendlyFileIssue(error: unknown, doc?: Document): string {
  const message = error instanceof Error ? error.message : 'Invalid file';
  const issues = message
    .replace(/^Edited:\s*/, '')
    .split('\n')
    .map((line) => {
      const photo = /^Photo (?:changed|invalid): (.*)$/.exec(line);
      if (photo) {
        const info = doc?.photos.find((p) => p.name === photo[1]);
        return info
          ? `${slotLabel(info.slot)} photo was edited`
          : `The photo "${photo[1]}" was edited or could not be read`;
      }
      return line === 'Photo count changed' ? 'The number of photos changed' : line;
    });
  return `Edited: ${issues.join('; ')}`;
}
/** Read-only preview: validate the envelope and JPEGs without accepting changed digests for signing or storage. */
export async function editedFilePreview(input: File): Promise<Exchange | undefined> {
  if (
    input.size > MAX_FILE ||
    !/\.json$/i.test(input.name) ||
    !['', 'application/json', 'text/plain'].includes(input.type)
  )
    return;
  try {
    const raw = object(JSON.parse(await input.text()));
    const doc = readDocument(raw.document);
    if (!Array.isArray(raw.photos) || raw.photos.length > 6) return;
    const corrected = structuredClone(doc);
    for (const info of corrected.photos) {
      const attached = raw.photos.find((p) => object(p).name === info.name);
      if (!attached || typeof attached.data !== 'string') return;
      info.sha256 = await photoHash(attached.data);
    }
    const checked = await parseExchange(JSON.stringify({ ...raw, document: corrected }));
    return { ...checked, document: doc };
  } catch {
    return;
  }
}
