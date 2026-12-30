import { ccc } from '@ckb-ccc/ccc';
import { photoHash, type Document, type Photo, type Slot } from './document.ts';
import { newRental, type Rental } from './store.ts';

async function samplePhoto(slot: Slot, index: number): Promise<Photo> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="720" viewBox="0 0 960 720"><rect width="960" height="720" fill="#e7e5dd"/><rect x="170" y="210" width="620" height="340" rx="30" fill="#343a35"/><path d="M310 210l45-65h180l45 65" fill="#343a35"/><circle cx="480" cy="380" r="130" fill="#555e56"/><circle cx="480" cy="380" r="94" fill="#202923"/><circle cx="455" cy="350" r="26" fill="#6b8070"/><text x="40" y="65" fill="#62675f" font-family="Arial" font-size="28">Sample data · Camera ${index} · ${slot}</text></svg>`;
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 960;
    canvas.height = 720;
    canvas.getContext('2d')!.drawImage(image, 0, 0);
    return { name: `${slot}.jpg`, data: canvas.toDataURL('image/jpeg', 0.82) };
  } finally {
    URL.revokeObjectURL(url);
  }
}
export async function sampleRentals(): Promise<Rental[]> {
  const rows: Rental[] = [];
  for (let index = 1; index <= 2; index++) {
    const row = newRental();
    row.sample = true;
    row.renterName = `Sample renter ${index}`;
    row.privateNote = 'Sample data. Local draft only; no record has been sent.';
    const document: Document = {
      v: 1,
      kind: 'handover',
      salt: ccc.hexFrom(crypto.getRandomValues(new Uint8Array(32))),
      item: { name: `Sample camera ${index}`, serial: `SAMPLE-${index}` },
      checklist: ['Camera body', 'Screen', 'Lens', 'Battery', 'Charger', 'Memory card', 'Strap'].map((label) => ({
        label,
        ok: false,
        note: '',
      })),
      photos: [],
      note: 'Sample data. Review and replace before real use.',
      createdAt: new Date().toISOString(),
    };
    const photos: Photo[] = [];
    for (const slot of ['front', 'back', 'screen', 'lens', 'accessories'] as const) {
      const photo = await samplePhoto(slot, index);
      photos.push(photo);
      document.photos.push({ name: photo.name, slot, sha256: await photoHash(photo.data), marks: [] });
    }
    row.editor = { document, photos };
    rows.push(row);
  }
  return rows;
}
