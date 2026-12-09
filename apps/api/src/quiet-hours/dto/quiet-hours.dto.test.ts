import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';

import { type UnknownRecord } from '@workspace/runtime-safety';
import { SetQuietHoursDto } from './quiet-hours.dto';

const invalidProperties = (payload: UnknownRecord) =>
  validateSync(plainToInstance(SetQuietHoursDto, payload), {
    whitelist: true,
    forbidNonWhitelisted: true,
  }).map((error) => error.property);

describe('SetQuietHoursDto', () => {
  it.each([
    [1380, 420],
    [0, 1425],
    [1425, 0],
    [420, 1380],
  ])('accepts %i to %i', (startMinute, endMinute) => {
    expect(invalidProperties({ startMinute, endMinute })).toEqual([]);
  });

  it('rejects a bound off the 15-minute grid', () => {
    expect(invalidProperties({ startMinute: 1, endMinute: 420 })).toEqual([
      'startMinute',
    ]);
    expect(invalidProperties({ startMinute: 60, endMinute: 425 })).toEqual([
      'endMinute',
    ]);
  });

  it.each([-15, 1440, 1455])('rejects the out-of-range bound %i', (value) => {
    expect(invalidProperties({ startMinute: value, endMinute: 420 })).toEqual([
      'startMinute',
    ]);
  });

  it('rejects a non-integer bound', () => {
    expect(invalidProperties({ startMinute: 7.5, endMinute: 420 })).toContain(
      'startMinute',
    );
    expect(invalidProperties({ startMinute: '60', endMinute: 420 })).toContain(
      'startMinute',
    );
  });

  it('rejects equal bounds on the end', () => {
    expect(invalidProperties({ startMinute: 420, endMinute: 420 })).toEqual([
      'endMinute',
    ]);
  });

  it('rejects a missing field', () => {
    expect(invalidProperties({ startMinute: 1380 })).toContain('endMinute');
    expect(invalidProperties({ endMinute: 420 })).toContain('startMinute');
    expect(invalidProperties({})).toEqual(['startMinute', 'endMinute']);
  });

  it('rejects a user id', () => {
    expect(
      invalidProperties({ startMinute: 1380, endMinute: 420, userId: 'x' }),
    ).toEqual(['userId']);
  });
});
