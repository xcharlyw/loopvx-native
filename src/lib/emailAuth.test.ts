import { emailFormProblem, emailSignInError, isEmailOnlyUser } from './emailAuth';

describe('emailAuth', () => {
  it('words a wrong password / unknown user in German', () => {
    expect(emailSignInError('Invalid login credentials')).toBe('E-Mail oder Passwort stimmt nicht.');
    expect(emailSignInError('Email not confirmed')).toMatch(/bestätigt/);
    expect(emailSignInError('Failed to fetch')).toMatch(/Verbindung/);
    expect(emailSignInError(undefined)).toMatch(/fehlgeschlagen/);
  });
  it('validates the form', () => {
    expect(emailFormProblem('', 'x')).toMatch(/E-Mail/);
    expect(emailFormProblem('a@b.at', '')).toMatch(/Passwort/);
    expect(emailFormProblem(' a@b.at ', 'pw')).toBeNull();
  });
  it('knows users without a Google identity', () => {
    expect(isEmailOnlyUser({ app_metadata: { provider: 'email', providers: ['email'] } })).toBe(true);
    expect(isEmailOnlyUser({ app_metadata: { provider: 'google', providers: ['google'] } })).toBe(false);
    expect(isEmailOnlyUser({ app_metadata: { provider: 'email', providers: ['email', 'google'] } })).toBe(false);
    expect(isEmailOnlyUser(null)).toBe(false);
  });
});
