/** The per-file `read` check and the refusals it counted for the audit. */
export interface GrepReadAdmission {
  /**
   * `true` only when the `read` group allows this canonical locator, and no
   * `read` reject matches one of the extra texts the caller supplies.
   */
  admit(locator: string, rejectTexts?: ReadonlyArray<string>): boolean;
  /**
   * Whether the `read` group would admit this locator, judged without a file
   * record: an excluded directory is counted nowhere and audited nowhere.
   */
  allows(locator: string): boolean;
  /** Files the `read` group refused; owner-visible through the audit only. */
  readonly refused: number;
  /**
   * Record the refusals as one derived `grep-file` decision carrying the
   * count, so the completion audit reports how many files policy hid without
   * one record per file.
   */
  recordRefusals(): void;
}
