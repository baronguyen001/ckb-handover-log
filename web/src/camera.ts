import { button, element } from './ui.ts';

export async function capturePhoto(position: string): Promise<File | undefined> {
  if (!navigator.mediaDevices?.getUserMedia)
    throw new Error('Camera access is unavailable. Choose a new photo from this device instead.');
  const dialog = element('dialog');
  dialog.className = 'camera-dialog';
  dialog.append(element('h2', `Photograph the ${position}`));
  const frame = element('div');
  frame.className = 'live-camera';
  const video = element('video');
  video.autoplay = true;
  video.muted = true;
  video.playsInline = true;
  const guide = element('div');
  guide.className = 'live-guide';
  guide.append(element('span', 'Keep the whole area inside the frame'));
  frame.append(video, guide);
  const help = element('p', 'Opening camera...');
  let captured: File | undefined;
  const take = button(
    'Take photo',
    () => {
      if (!video.videoWidth) return;
      take.disabled = true;
      const scale = Math.min(1, 1600 / Math.max(video.videoWidth, video.videoHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(
        (blob) => {
          if (blob) captured = new File([blob], `${position}.jpg`, { type: 'image/jpeg' });
          dialog.close();
        },
        'image/jpeg',
        0.86,
      );
    },
    true,
  );
  take.disabled = true;
  dialog.append(
    frame,
    help,
    take,
    button('Cancel', () => dialog.close()),
  );
  const closed = new Promise<void>((resolve) => {
    dialog.onclose = () => resolve();
  });
  const leave = () => dialog.close();
  window.addEventListener('pagehide', leave);
  document.body.append(dialog);
  dialog.showModal();
  let stream: MediaStream | undefined;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1600 }, height: { ideal: 1200 } },
    });
    if (!dialog.open) return;
    video.srcObject = stream;
    await video.play();
    take.disabled = false;
    help.textContent = 'Use even light. Keep the camera still, then take the photo.';
    await closed;
    return captured;
  } catch {
    throw new Error('Camera access failed. Allow the camera for this site, or choose a new photo from this device.');
  } finally {
    stream?.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
    window.removeEventListener('pagehide', leave);
    if (dialog.open) dialog.close();
    dialog.remove();
  }
}
