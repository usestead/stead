import { type BundledLanguage, bundledLanguages } from "shiki";

// Load this module with `import()` only: Shiki is not part of any page's
// first load (apps/web chat-bundle-boundary.test.ts).
export { codeToHtml, codeToTokens } from "shiki";

/**
 * The Shiki grammar for a path's file extension or bare file name
 * (`Dockerfile`), or `undefined` when Shiki bundles none. A trailing `read`
 * selector (`main.ts:3-4`) is ignored.
 */
export function languageForPath(path: string): BundledLanguage | undefined {
  const name = (path.split("/").at(-1) ?? "").toLowerCase();

  const extension = name.includes(".")
    ? name.slice(name.lastIndexOf(".") + 1)
    : name;

  const candidate = extension.split(":")[0] ?? "";

  // SAFETY: `Object.hasOwn` just confirmed `candidate` is a key of
  // `bundledLanguages`, whose keys are exactly `BundledLanguage`.
  return Object.hasOwn(bundledLanguages, candidate)
    ? (candidate as BundledLanguage)
    : undefined;
}
