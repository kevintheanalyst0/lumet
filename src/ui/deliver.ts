import { h } from './dom';

/** Share sheet on iOS (lets the user pick Files/AirDrop/Mail), plain download elsewhere. Returns false if cancelled. */
export async function deliverBlob(blob: Blob, name: string): Promise<boolean> {
  const asFile = new File([blob], name, { type: blob.type });
  if (navigator.canShare?.({ files: [asFile] })) {
    try {
      await navigator.share({ files: [asFile] });
      return true;
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return false;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return true;
}
