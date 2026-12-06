export type StrengthEstimator = (
  password: string,
  userInputs: ReadonlyArray<string>,
) => number;

/** The zxcvbn-ts engine and its dictionaries, about 1 MB of them, so they
 *  load on the first focus of a new-password field, and only once. */
let loading: Promise<StrengthEstimator> | undefined;

export function loadStrengthEstimator(): Promise<StrengthEstimator> {
  loading ??= Promise.all([
    import("@zxcvbn-ts/core"),
    import("@zxcvbn-ts/language-common"),
    import("@zxcvbn-ts/language-en"),
  ])
    .then(([core, common, en]) => {
      const zxcvbn = new core.ZxcvbnFactory({
        translations: en.translations,
        graphs: common.adjacencyGraphs,
        dictionary: { ...common.dictionary, ...en.dictionary },
      });

      return (password: string, userInputs: ReadonlyArray<string>) =>
        zxcvbn.check(password, [...userInputs]).score;
    })
    .catch((error: unknown) => {
      // A failed chunk load must not stick: the next focus tries again.
      loading = undefined;
      throw error;
    });

  return loading;
}
