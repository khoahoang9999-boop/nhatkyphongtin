// Utility to load Vietnamese Times New Roman (Tinos / NotoSerif) TTF font into jsPDF

let cachedFontRegularBase64: string | null = null;
let cachedFontBoldBase64: string | null = null;

/**
 * Convert ArrayBuffer to Base64 string
 */
function arrayBufferToBase64(buffer: ArrayBuffer): string {
  let binary = '';
  const bytes = new Uint8Array(buffer);
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary);
}

/**
 * Helper to try fetching from multiple CDNs
 */
async function fetchFontWithFallbacks(urls: string[]): Promise<string | null> {
  for (const url of urls) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        const buf = await res.arrayBuffer();
        if (buf.byteLength > 1000) {
          return arrayBufferToBase64(buf);
        }
      }
    } catch (e) {
      // Continue to next fallback
    }
  }
  return null;
}

/**
 * Fetch and load Vietnamese Times New Roman (Tinos / Noto Serif) Unicode font into jsPDF VFS
 */
export async function loadVietnameseFontToJsPDF(doc: any): Promise<boolean> {
  try {
    if (!cachedFontRegularBase64) {
      cachedFontRegularBase64 = await fetchFontWithFallbacks([
        'https://cdn.jsdelivr.net/gh/googlefonts/tinos@main/fonts/ttf/Tinos-Regular.ttf',
        'https://raw.githubusercontent.com/google/fonts/main/apache/tinos/Tinos-Regular.ttf',
        'https://cdn.jsdelivr.net/gh/googlefonts/noto-fonts@master/hinted/ttf/NotoSerif/NotoSerif-Regular.ttf',
        'https://cdnjs.cloudflare.com/ajax/libs/pdfmake/0.2.7/fonts/Roboto/Roboto-Regular.ttf',
      ]);
    }

    if (!cachedFontBoldBase64) {
      cachedFontBoldBase64 = await fetchFontWithFallbacks([
        'https://cdn.jsdelivr.net/gh/googlefonts/tinos@main/fonts/ttf/Tinos-Bold.ttf',
        'https://raw.githubusercontent.com/google/fonts/main/apache/tinos/Tinos-Bold.ttf',
        'https://cdn.jsdelivr.net/gh/googlefonts/noto-fonts@master/hinted/ttf/NotoSerif/NotoSerif-Bold.ttf',
        'https://cdnjs.cloudflare.com/ajax/libs/pdfmake/0.2.7/fonts/Roboto/Roboto-Medium.ttf',
      ]);
    }

    if (cachedFontRegularBase64) {
      doc.addFileToVFS('TimesNewRoman-Regular.ttf', cachedFontRegularBase64);
      doc.addFont('TimesNewRoman-Regular.ttf', 'TimesNewRoman', 'normal');
    }

    if (cachedFontBoldBase64) {
      doc.addFileToVFS('TimesNewRoman-Bold.ttf', cachedFontBoldBase64);
      doc.addFont('TimesNewRoman-Bold.ttf', 'TimesNewRoman', 'bold');
    }

    if (cachedFontRegularBase64 || cachedFontBoldBase64) {
      doc.setFont('TimesNewRoman', 'normal');
      return true;
    }
  } catch (err) {
    console.warn('Could not load Times New Roman font for jsPDF, fallback to default:', err);
  }

  return false;
}
