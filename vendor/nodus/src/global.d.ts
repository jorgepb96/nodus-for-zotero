// The one desktop API the vendored editor components read. In Notepad the
// download button always gets an onDownload handler, so this is never called.
declare global {
  interface Window {
    nodus: { getPageAsset(hash: string): Promise<ArrayBuffer | null> };
  }
}

export {};
