/** One problem with one field. Messages are shown to the user and never repeat what they entered. */
export interface FieldIssue<Field extends string = string> {
  field: Field;
  message: string;
}

export class ValidationError extends Error {
  readonly issues: readonly FieldIssue[];

  constructor(issues: readonly FieldIssue[]) {
    super(issues.map((issue) => issue.message).join('\n'));
    this.name = 'ValidationError';
    this.issues = issues;
  }
}

/** The item cannot be deleted because something depends on it. */
export class InUseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InUseError';
  }
}

export class NotFoundError extends Error {
  constructor(what: string) {
    super(`This ${what} no longer exists`);
    this.name = 'NotFoundError';
  }
}
