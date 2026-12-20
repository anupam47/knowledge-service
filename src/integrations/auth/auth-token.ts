const MAX_TOKEN_LENGTH = 8192;

export function isValidAccessToken(token: string): boolean {
  return (
    token.length > 0 && token.length <= MAX_TOKEN_LENGTH && /^[A-Za-z0-9._~+/-]+=*$/u.test(token)
  );
}

export function parseBearerAuthorization(header: string): string | null {
  const match = /^Bearer +(.+)$/iu.exec(header);
  const token = match?.[1];

  if (!token || !isValidAccessToken(token)) {
    return null;
  }

  return token;
}
