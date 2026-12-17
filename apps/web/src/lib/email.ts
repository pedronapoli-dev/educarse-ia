// The browser's own rule for <input type="email"> (WHATWG), with one difference: the
// domain needs at least one dot, since sign-up only makes sense with a real address.
const EMAIL_PATTERN =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/

export const isValidEmail = (email: string): boolean => EMAIL_PATTERN.test(email.trim())
