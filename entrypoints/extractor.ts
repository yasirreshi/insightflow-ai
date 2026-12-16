import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script';
import { extractPage, type ExtractMode } from '../src/core/extraction/extract';

/**
 * Injected on demand (scripting.executeScript) into the tab the user chose. It only reads the
 * rendered DOM; it never modifies the page, sends network requests or reads cookies/storage.
 */
export default defineUnlistedScript(() => {
  (globalThis as Record<string, unknown>).__insightflowExtract = (mode: ExtractMode) => {
    try {
      return { ok: true, content: extractPage(document, window, location.href, mode) };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  };
});
