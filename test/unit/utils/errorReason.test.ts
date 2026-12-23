import { withErrorReason } from '../../../src/utils/errorReason';

describe('withErrorReason', () => {
  it('appends the first line of the error message', () => {
    const error = new Error('record-add: error: unrecognized arguments: --foo\nTraceback ...');
    expect(withErrorReason('Failed to save secret', error)).toBe(
      'Failed to save secret: record-add: error: unrecognized arguments: --foo'
    );
  });

  it('skips leading blank lines', () => {
    expect(withErrorReason('Failed', new Error('\n  \nFolder not found'))).toBe('Failed: Folder not found');
  });

  it('accepts a string error', () => {
    expect(withErrorReason('Failed', 'boom')).toBe('Failed: boom');
  });

  it('caps long reasons at 200 characters', () => {
    const result = withErrorReason('Failed', new Error('x'.repeat(500)));
    expect(result).toBe(`Failed: ${'x'.repeat(197)}...`);
  });

  it('returns the message unchanged when there is no reason', () => {
    expect(withErrorReason('Failed', new Error(''))).toBe('Failed');
    expect(withErrorReason('Failed', undefined)).toBe('Failed');
    expect(withErrorReason('Failed', { code: 1 })).toBe('Failed');
  });
});
