import { describe, expect, it } from 'vitest';
import { canReplaceUnreadableBackup } from './cloud-sync';
import { decryptText, encryptText } from './crypto';

describe('replacing a cloud backup whose passphrase was forgotten', () => {
  it('is allowed only from a phone that holds movements', () => {
    expect(canReplaceUnreadableBackup({ movements: 0 })).toBe(false);
    expect(canReplaceUnreadableBackup({ movements: 1 })).toBe(true);
    expect(canReplaceUnreadableBackup({ movements: 39 })).toBe(true);
  });
  it('the replacement opens only with the new phrase, never with the forgotten one', async () => {
    const replacement = await encryptText('{"movimientos":39}', 'frase nueva larga', 1000);
    expect(await decryptText(replacement, 'frase nueva larga', 1000)).toBe('{"movimientos":39}');
    await expect(decryptText(replacement, 'frase olvidada', 1000)).rejects.toMatchObject({ code: 'bad-passphrase' });
  });
});
