import { classifyKsmError } from '../../../src/services/ksmErrors';

const serverError = (body: object): Error => new Error(JSON.stringify(body));

describe('classifyKsmError', () => {
  describe('transient', () => {
    it.each([
      ['throttle error', Object.assign(new Error('Request throttled by Keeper backend; exhausted 5 retries'), { name: 'KeeperThrottleError' })],
      ['SDK timeout', new Error('Request to https://keepersecurity.com/api/rest/sm/v1/get_secret timed out after 30000ms')],
      ['network error', Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })],
      ['DNS error', Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' })],
      ['server 5xx', new Error('unknown ksm error, code 503')],
      ['throttled JSON', serverError({ result_code: 'throttled' })],
    ])('%s', (_label, error) => {
      expect(classifyKsmError(error)).toEqual({ kind: 'transient' });
    });
  });

  describe('auth', () => {
    it.each([
      ['access_denied code', serverError({ result_code: 'access_denied', message: 'Signature is invalid' })],
      ['legacy error field', serverError({ error: 'invalid_client_version' })],
      ['key rotation code', serverError({ result_code: 'key', key_id: 7 })],
      ['token expired text', new Error('One time token expired: token expired')],
      ['missing client id', new Error('Client Id is missing from the configuration')],
    ])('%s', (_label, error) => {
      expect(classifyKsmError(error)).toEqual({ kind: 'auth' });
    });
  });

  describe('server-rejected', () => {
    it('uses the server message', () => {
      expect(
        classifyKsmError(serverError({ result_code: 'error', message: 'Too many records' }))
      ).toEqual({ kind: 'server-rejected', serverMessage: 'Too many records' });
    });

    it('uses the code when there is no message', () => {
      expect(classifyKsmError(serverError({ error: 'records_limit' }))).toEqual({
        kind: 'server-rejected',
        serverMessage: 'records_limit',
      });
    });

    it('caps a long server message at 200 characters', () => {
      const result = classifyKsmError(serverError({ result_code: 'error', message: 'x'.repeat(500) }));
      expect(result.serverMessage).toBe(`${'x'.repeat(197)}...`);
    });
  });

  describe('other', () => {
    it.each([
      ['plain error', new Error('boom')],
      ['invalid JSON', new Error('{not json')],
      ['not an Error', 'boom'],
      ['undefined', undefined],
    ])('%s', (_label, error) => {
      expect(classifyKsmError(error)).toEqual({ kind: 'other' });
    });
  });
});
