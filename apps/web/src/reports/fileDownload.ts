export function downloadBlobFile(filename: string, blob: Blob): void {
  if (typeof URL.createObjectURL !== 'function') {
    throw new Error('This browser does not support local file downloads.');
  }

  let objectUrl: string | null = null;
  let anchor: HTMLAnchorElement | null = null;
  try {
    objectUrl = URL.createObjectURL(blob);
    anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    anchor.hidden = true;
    document.body.append(anchor);
    anchor.click();
  } finally {
    anchor?.remove();
    if (objectUrl !== null) URL.revokeObjectURL(objectUrl);
  }
}
