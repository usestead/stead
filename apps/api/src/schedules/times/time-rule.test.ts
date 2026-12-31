import { nextCronTime, resolveTimeRule } from './time-rule';

const NOW = new Date('2027-01-01T09:00:00Z');
const MADRID = 'Europe/Madrid';
const BERLIN = 'Europe/Berlin';

const at = (time: string, timeZone = MADRID, now = NOW) =>
  resolveTimeRule({ at: time, timeZone }, now);

const cron = (expression: string, timeZone = MADRID, now = NOW) =>
  resolveTimeRule({ cron: expression, timeZone }, now);

describe('an instant', () => {
  it('is a local time in its zone', () => {
    expect(at('2027-01-08T15:00')).toEqual({
      rule: { at: '2027-01-08T15:00', cron: null },
      timeZone: MADRID,
      nextAt: new Date('2027-01-08T14:00:00Z'),
    });
    expect(at('2027-07-08T15:00')).toMatchObject({
      nextAt: new Date('2027-07-08T13:00:00Z'),
    });
    expect(at('2027-01-01T00:30', 'Pacific/Kiritimati')).toEqual({
      refusal: 'invalid_time',
    });
    expect(at('2027-01-02T00:30', 'Pacific/Kiritimati')).toMatchObject({
      nextAt: new Date('2027-01-01T10:30:00Z'),
    });
    expect(at('2027-01-01T00:30', 'Pacific/Pago_Pago')).toMatchObject({
      nextAt: new Date('2027-01-01T11:30:00Z'),
    });
  });

  it('can have the form of the temporal anchor', () => {
    expect(at('2027-01-08 15:00')).toEqual(at('2027-01-08T15:00'));
  });

  it('is after now and at most 366 days away', () => {
    expect(at('2027-01-01T10:00')).toEqual({ refusal: 'invalid_time' });
    expect(at('2027-01-01T10:01')).toMatchObject({
      nextAt: new Date('2027-01-01T09:01:00Z'),
    });
    expect(at('2028-01-02T10:00')).toMatchObject({
      nextAt: new Date('2028-01-02T09:00:00Z'),
    });
    expect(at('2028-01-02T10:01')).toEqual({ refusal: 'invalid_time' });
  });

  it.each([
    '2027-02-30T10:00',
    '2027-13-01T10:00',
    '2027-01-08T24:00',
    '2027-01-08T10:60',
    '2027-01-08T10:00Z',
    '2027-01-08T10:00+01:00',
    '2027-01-08',
    'tomorrow',
    '',
  ])('refuses %j', (time) => {
    expect(at(time)).toEqual({ refusal: 'invalid_time' });
  });

  it('refuses a time that a clock change skips, and takes the first of two', () => {
    expect(at('2027-03-28T02:30', BERLIN)).toEqual({ refusal: 'invalid_time' });
    expect(at('2027-03-28T03:00', BERLIN)).toMatchObject({
      nextAt: new Date('2027-03-28T01:00:00Z'),
    });
    expect(at('2027-10-31T02:30', BERLIN)).toMatchObject({
      nextAt: new Date('2027-10-31T00:30:00Z'),
    });
  });
});

describe('a cron expression', () => {
  it('gives its first time after now', () => {
    expect(cron('0 8 * * 1-5')).toEqual({
      rule: { at: null, cron: '0 8 * * 1-5' },
      timeZone: MADRID,
      nextAt: new Date('2027-01-04T07:00:00Z'),
    });
    expect(cron(' 0  8 * jan,FEB mon-fri/2 ')).toMatchObject({
      rule: { cron: '0 8 * jan,FEB mon-fri/2' },
    });
    expect(cron('0 10 * * *')).toMatchObject({
      nextAt: new Date('2027-01-02T09:00:00Z'),
    });
  });

  it.each([
    '',
    '@daily',
    '0 8 * *',
    '0 0 8 * * *',
    '0 8 L * *',
    '0 8 * * 1#2',
    'H 8 * * *',
    '0 8 * * foo',
    '0 25 * * *',
    '0 8 30 2 *',
    '0 8 ? * *',
  ])('refuses %j', (expression) => {
    expect(cron(expression)).toEqual({ refusal: 'invalid_time' });
  });

  it.each([
    ['*/15 * * * *', false],
    ['*/14 * * * *', true],
    ['*/5 * * * *', true],
    ['* * * * *', true],
    ['0,14 8 * * *', true],
    ['0,15 8 * * *', false],
    ['0,50 * * * *', true],
    ['10,55 * * * *', false],
    ['7 * * * *', false],
  ])('judges the gap of %s', (expression, refused) => {
    const outcome = cron(expression);
    expect('refusal' in outcome ? outcome.refusal : undefined).toBe(
      refused ? 'too_frequent' : undefined,
    );
  });

  it('lets no expression through whose real times are close', () => {
    // The seeds make each case repeatable.
    let state = 7;

    const next = (bound: number) => {
      state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;

      return state % bound;
    };

    let accepted = 0;

    for (let seed = 0; seed < 120; seed += 1) {
      const minutes = Array.from({ length: 1 + next(4) }, () => next(60));
      const step = 1 + next(12);
      const expression = `${minutes.join(',')} */${step} * * ${next(2) ? '*' : '1-5'}`;

      if ('refusal' in cron(expression, BERLIN)) continue;

      accepted += 1;
      let last = new Date('2027-03-27T20:00:00Z');

      for (let fire = 0; fire < 30; fire += 1) {
        const time = nextCronTime(expression, BERLIN, last, last);

        if (time === undefined) throw new Error(expression);

        // The failure names the expression.
        if (fire > 0 && time.getTime() - last.getTime() < 15 * 60_000)
          expect.fail(expression);

        last = time;
      }
    }

    expect(accepted).toBeGreaterThan(20);
  });

  it('fires one time when a clock change skips or repeats its hour', () => {
    const from = (start: string, count: number) => {
      const times: Array<string> = [];
      let last = new Date(start);

      while (times.length < count) {
        const time = nextCronTime('30 2 * * *', BERLIN, last, last);

        if (time === undefined) throw new Error('no time');

        times.push(time.toISOString());
        last = time;
      }

      return times;
    };

    expect(from('2027-03-27T12:00:00Z', 2)).toEqual([
      '2027-03-28T01:30:00.000Z',
      '2027-03-29T00:30:00.000Z',
    ]);
    expect(from('2027-10-30T12:00:00Z', 2)).toEqual([
      '2027-10-31T00:30:00.000Z',
      '2027-11-01T01:30:00.000Z',
    ]);
  });

  it('counts from the planned time, so a wait in a repeated hour adds no fire', () => {
    const planned = new Date('2027-10-31T00:30:00Z');

    expect(
      nextCronTime(
        '30 2 * * *',
        BERLIN,
        planned,
        new Date('2027-10-31T01:05:00Z'),
      ),
    ).toEqual(new Date('2027-11-01T01:30:00Z'));
  });

  it('skips every time that passed, also after years', () => {
    expect(
      nextCronTime(
        '*/15 * * * *',
        MADRID,
        new Date('2020-01-01T00:00:00Z'),
        NOW,
      ),
    ).toEqual(new Date('2027-01-01T09:15:00Z'));
  });
});

it('takes exactly one rule, and a zone that exists', () => {
  const both = { at: '2027-01-08T15:00', cron: '0 8 * * *', timeZone: MADRID };
  expect(resolveTimeRule(both, NOW)).toEqual({ refusal: 'invalid_time' });
  expect(resolveTimeRule({ timeZone: MADRID }, NOW)).toEqual({
    refusal: 'invalid_time',
  });

  for (const zone of ['Europe/Atlantis', '+02:00', ''])
    expect(cron('0 8 * * *', zone)).toEqual({ refusal: 'invalid_time_zone' });
});

it.each([
  ['europe/madrid', 'Europe/Madrid'],
  ['Asia/Kolkata', 'Asia/Kolkata'],
])('stores the zone %s as %s', (typed, stored) => {
  expect(cron('0 8 * * *', typed)).toMatchObject({ timeZone: stored });
  expect(
    resolveTimeRule({ at: '2027-01-08T15:00', timeZone: typed }, NOW),
  ).toMatchObject({ timeZone: stored });
});
