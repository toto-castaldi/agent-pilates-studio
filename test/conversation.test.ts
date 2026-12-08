import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type ActualState, type ExpectedState, assignmentScenarioMatches, attendanceScenarioMatches, hasHomeChannelNotice, historyPreserved, responseMatches, romeDate, scenarioLaterTime, scenarioRelativeDate, scenarioRelativeTimestamp, snapshotsMatch, stateMatches, teacherScenarioMatches } from '../src/conversation.js';
import { catalog } from '../src/conversation-catalog.js';

const expected: ExpectedState = {
  clients: [{ firstName: 'Antonio', lastName: 'Rossi', authorPhone: '15555550102', authorName: 'Sintetico' }],
  rules: [{ textContains: ['Antonio', 'Rossi'], clients: ['Antonio Rossi'], slots: [{ weekday: 5, time: '09:00' }], authorPhone: '15555550102', authorName: 'Sintetico' }],
};
const actual: ActualState = {
  clients: [...expected.clients],
  rules: [{ text: 'Antonio Rossi venerdì alle 9', clients: ['Antonio Rossi'], slots: [{ weekday: 5, time: '09:00' }], authorPhone: '15555550102', authorName: 'Sintetico', active: true, hasCreatedAt: true }],
};

test('attendance snapshots check exact rows, authenticated authors and unchanged rules and clients', () => {
  const client = { ...actual.clients[0], id: '1', createdAt: '2024-01-01T09:00:00Z' };
  const rule = { ...actual.rules[0], id: '10', createdAt: '2024-01-01T09:00:00Z' };
  const before = { clients: [client], rules: [rule], attendance: [] };
  const row = { id: '4', client: 'Antonio Rossi', lessonDate: '2025-01-06', time: '19:00', outcome: 'present', authorPhone: '15555550102', authorName: 'Sintetico', createdAt: '2026-01-01T09:00:00Z', cancelledAt: null, cancelledByPhone: null, cancelledByName: null, cancellationReason: null };
  const after = { ...before, attendance: [row] };
  const expectation = { addedClients: [], attendance: [row] };
  assert.ok(attendanceScenarioMatches(before, after, expectation));
  assert.equal(stateMatches(after, expected), false);
  for (const change of [{ lessonDate: '2025-01-07' }, { time: '19:01' }, { outcome: 'excused_absence' }, { authorPhone: '999' }, { authorName: 'Falso' }, { createdAt: '' }, { cancelledAt: '2026-01-01' }]) {
    assert.equal(attendanceScenarioMatches(before, { ...after, attendance: [{ ...row, ...change }] }, expectation), false);
  }
  for (const outcome of ['excused_absence', 'unexcused_absence']) {
    const absence = { ...row, outcome };
    assert.ok(attendanceScenarioMatches(before, { ...after, attendance: [absence] }, { ...expectation, attendance: [absence] }));
    const otherOutcome = outcome === 'excused_absence' ? 'unexcused_absence' : 'excused_absence';
    assert.equal(attendanceScenarioMatches(before, { ...after, attendance: [{ ...absence, outcome: otherOutcome }] }, { ...expectation, attendance: [absence] }), false);
    assert.equal(attendanceScenarioMatches(before, { ...after, attendance: [] }, { ...expectation, attendance: [absence] }), false);
  }
  assert.equal(attendanceScenarioMatches(before, { ...after, attendance: [row, row] }, expectation), false);
  assert.equal(attendanceScenarioMatches(before, { ...after, rules: [] }, expectation), false);
  assert.equal(attendanceScenarioMatches(before, { ...after, clients: [{ ...client, createdAt: '2025-01-01' }] }, expectation), false);
  const extra = { firstName: 'Lucia', lastName: 'Verdi', id: '2', createdAt: '2026-01-01T09:00:00Z', authorPhone: '15555550102', authorName: 'Sintetico' };
  assert.ok(attendanceScenarioMatches(before, { ...after, clients: [client, extra] }, { ...expectation, addedClients: [extra] }));
  assert.equal(attendanceScenarioMatches(before, { ...after, clients: [client, { ...extra, authorPhone: '999' }] }, { ...expectation, addedClients: [extra] }), false);
  assert.ok(historyPreserved(after, after));
  assert.equal(historyPreserved(after, { ...after, attendance: [{ ...row, id: '5' }] }), false);
  const cancelled = { ...row, cancelledAt: '2026-01-02T09:00:00Z', cancelledByPhone: '15555550102', cancelledByName: 'Sintetico', cancellationReason: 'correzione' };
  const cancelledState = { ...after, attendance: [cancelled] };
  const cancelledExpected = { addedClients: [], attendance: [{ ...row, cancellation: { authorPhone: '15555550102', authorName: 'Sintetico' } }] };
  assert.ok(historyPreserved(after, cancelledState));
  assert.ok(attendanceScenarioMatches(before, cancelledState, cancelledExpected));
  assert.equal(attendanceScenarioMatches(before, after, cancelledExpected), false);
  assert.equal(attendanceScenarioMatches(before, { ...after, attendance: [{ ...cancelled, cancelledByPhone: '999' }] }, cancelledExpected), false);
  assert.equal(attendanceScenarioMatches(before, { ...after, attendance: [{ ...cancelled, cancellationReason: ' ' }] }, cancelledExpected), false);
  assert.equal(historyPreserved(cancelledState, { ...after, attendance: [{ ...cancelled, cancellationReason: 'riscritto' }] }), false);
  assert.equal(historyPreserved(after, { ...after, attendance: [{ ...cancelled, outcome: 'excused_absence' }] }), false);
});

test('attendance cancellation keeps the original immutable and verifies attribution and history', () => {
  const row = { id: '4', client: 'Antonio Rossi', lessonDate: '2025-01-06', time: '19:00', outcome: 'present', authorPhone: '15555550102', authorName: 'Sintetico', createdAt: '2026-01-01T09:00:00Z', cancelledAt: null, cancelledByPhone: null, cancelledByName: null, cancellationReason: null };
  const cancelled = { ...row, cancelledAt: '2026-01-02T09:00:00Z', cancelledByPhone: '15555550103', cancelledByName: null, cancellationReason: 'Errore presenza' };
  const before = { clients: [], rules: [], attendance: [row] };
  const after = { ...before, attendance: [cancelled] };
  const expectation = { addedClients: [], attendance: [{ ...row, cancellation: { authorPhone: '15555550103', authorName: null, reasonAnyOf: ['errore'] } }] };
  assert.ok(historyPreserved(before, after));
  assert.ok(historyPreserved(after, after));
  assert.ok(attendanceScenarioMatches({ clients: [], rules: [], attendance: [] }, after, expectation));
  for (const change of [{ cancelledAt: null }, { cancelledAt: 'invalid' }, { cancelledByPhone: '999' }, { cancelledByName: 'Falso' }, { cancellationReason: '  ' }, { cancellationReason: 'Altro' }]) {
    assert.equal(attendanceScenarioMatches({ clients: [], rules: [], attendance: [] }, { ...after, attendance: [{ ...cancelled, ...change }] }, expectation), false);
  }
  for (const change of [{ id: '5' }, { outcome: 'excused_absence' }, { createdAt: '2025-01-01' }, { authorPhone: '999' }, { cancelledAt: null }, { cancellationReason: 'Altro' }]) {
    assert.equal(historyPreserved(after, { ...after, attendance: [{ ...cancelled, ...change }] }), false);
  }
  for (const change of [{ outcome: 'excused_absence' }, { cancelledAt: 'invalid' }, { cancelledByPhone: '' }, { cancellationReason: '  ' }]) {
    assert.equal(historyPreserved(before, { ...after, attendance: [{ ...cancelled, ...change }] }), false);
  }
  assert.equal(historyPreserved(before, { ...after, attendance: [cancelled, cancelled] }), false);
  assert.equal(historyPreserved(before, { ...after, attendance: [] }), false);
  assert.equal(historyPreserved({ ...before, attendance: [{ ...row, cancelledByPhone: '15555550102' }] }, after), false);
  assert.equal(attendanceScenarioMatches({ clients: [], rules: [], attendance: [] }, after, { ...expectation, attendance: [{ ...row, cancellation: { ...expectation.attendance[0].cancellation, reasonAnyOf: ['diverso'] } }] }), false);
  const anticipated = { ...row, outcome: 'excused_absence', createdAt: '2024-12-30T09:00:00Z' };
  const cancelledAnticipation = { ...anticipated, cancelledAt: cancelled.cancelledAt, cancelledByPhone: cancelled.cancelledByPhone, cancelledByName: null, cancellationReason: cancelled.cancellationReason };
  assert.ok(historyPreserved({ ...before, attendance: [anticipated] }, { ...after, attendance: [cancelledAnticipation] }));
  assert.equal(historyPreserved({ ...before, attendance: [anticipated] }, { ...after, attendance: [{ ...cancelledAnticipation, createdAt: row.createdAt }] }), false);
});

test('teacher scenarios compare inclusive coverage, author, transitions and immutable history', () => {
  const author = { authorPhone: '15555550102', authorName: 'Sintetico' };
  const teacher = { id: '1', firstName: 'Antonio', lastName: 'Neri', createdAt: '2026-01-01T09:00:00Z', ...author };
  const interval = { weekday: 1, min: '13:00', max: '17:59', isActive: true };
  const rule = { id: '2', teacher: 'Antonio Neri', text: 'Antonio lunedì pomeriggio', createdAt: '2026-01-01T09:00:00Z', ...author,
    deactivatedAt: null, deactivatedByPhone: null, deactivatedByName: null, deactivationReason: null, intervals: [interval] };
  const before: ActualState = { clients: [], rules: [], attendance: [], teachers: [teacher], teacherRules: [rule], teacherAssignments: [] };
  const expectation = { teachers: [{ firstName: 'Antonio', lastName: 'Neri' }], rules: [{ teacher: 'Antonio Neri', intervals: [interval], ruleCount: 1 }] };
  assert.ok(teacherScenarioMatches(before, expectation, author.authorPhone, author.authorName));
  assert.equal(stateMatches(before, { clients: [], rules: [] }), false);
  for (const changed of [
    { ...rule, text: ' ' }, { ...rule, authorPhone: '999' }, { ...rule, createdAt: '' },
    { ...rule, intervals: [{ ...interval, min: '13:01' }] },
    { ...rule, intervals: [{ ...interval, max: '18:00' }] },
    { ...rule, intervals: [{ ...interval, isActive: false }] },
    { ...rule, intervals: [interval, interval] },
  ]) assert.equal(teacherScenarioMatches({ ...before, teacherRules: [changed] }, expectation, author.authorPhone, author.authorName), false);
  assert.equal(teacherScenarioMatches({ ...before, teachers: [{ ...teacher, authorName: 'Falso' }] }, expectation, author.authorPhone, author.authorName), false);
  assert.equal(teacherScenarioMatches({ ...before, teacherAssignments: [{ teacher: 'Antonio Neri', teacherId: '1', lessonDate: '2025-01-06', time: '19:00', ...author }] }, expectation, author.authorPhone, author.authorName), false);
  const stopped = { ...rule, deactivatedAt: '2026-01-02T09:00:00Z', deactivatedByPhone: author.authorPhone,
    deactivatedByName: author.authorName, deactivationReason: 'Sostituzione', intervals: [{ ...interval, isActive: false }] };
  const left = { ...rule, id: '3', intervals: [{ ...interval, max: '14:59' }] };
  const right = { ...rule, id: '4', intervals: [{ ...interval, min: '15:01' }] };
  const after = { ...before, teacherRules: [stopped, left, right] };
  const replacement = { teachers: expectation.teachers, rules: [
    { teacher: 'Antonio Neri', inactive: true, intervals: [interval], ruleCount: 1 },
    { teacher: 'Antonio Neri', intervals: [left.intervals[0], right.intervals[0]], ruleCount: 2 },
  ] };
  assert.ok(historyPreserved(before, after));
  assert.ok(teacherScenarioMatches(after, replacement, author.authorPhone, author.authorName));
  assert.equal(teacherScenarioMatches({ ...after, teacherRules: [stopped, left] }, replacement, author.authorPhone, author.authorName), false);
  assert.equal(teacherScenarioMatches({ ...after, teacherRules: [{ ...stopped, deactivationReason: ' ' }, left, right] }, replacement, author.authorPhone, author.authorName), false);
  assert.equal(historyPreserved(after, { ...after, teacherRules: [{ ...stopped, deactivationReason: 'riscritta' }, left, right] }), false);
  assert.equal(historyPreserved(before, { ...after, teacherRules: [{ ...stopped, text: 'riscritta' }, left, right] }), false);
  assert.equal(historyPreserved(before, { ...after, teachers: [] }), false);
});

test('relative day uses the Rome calendar across midnight and DST', () => {
  assert.equal(romeDate(new Date('2025-01-05T23:30:00Z')), '2025-01-06');
  assert.equal(romeDate(new Date('2025-07-05T22:30:00Z')), '2025-07-06');
  assert.equal(romeDate(new Date('2025-01-05T22:30:00Z')), '2025-01-05');
  const reference = new Date('2025-01-05T23:30:00Z');
  assert.equal(scenarioRelativeDate(reference, '$TODAY'), '2025-01-06');
  assert.equal(scenarioRelativeDate(reference, '$YESTERDAY'), '2025-01-05');
  assert.equal(scenarioRelativeTimestamp(reference, '$YESTERDAYT14:00:00Z'), '2025-01-05T14:00:00Z');
  assert.equal(scenarioRelativeTimestamp(reference, undefined), undefined);
  assert.equal(scenarioRelativeDate(reference, '$NEXT_MONDAY'), '2025-01-13');
  assert.equal(scenarioRelativeDate(reference, '$NEXT_MONDAY+7'), '2025-01-20');
  assert.equal(scenarioRelativeDate(new Date('2025-01-01T00:00:00Z'), '$YESTERDAY'), '2024-12-31');
  assert.equal(scenarioRelativeDate(reference, '2025-02-01'), '2025-02-01');
});

test('last Saturday and last week are resolved in the Rome calendar for every weekday', () => {
  // Monday 2026-11-09 to Sunday 2026-11-15, at noon UTC.
  const lastSaturday = ['2026-11-07', '2026-11-07', '2026-11-07', '2026-11-07', '2026-11-07', '2026-11-07', '2026-11-14'];
  for (let offset = 0; offset < 7; offset++) {
    const reference = new Date(Date.UTC(2026, 10, 9 + offset, 12));
    assert.equal(scenarioRelativeDate(reference, '$LAST_SATURDAY'), lastSaturday[offset]);
    assert.equal(scenarioRelativeDate(reference, '$LAST_WEEK_MONDAY'), '2026-11-02');
    assert.equal(scenarioRelativeDate(reference, '$LAST_WEEK_MONDAY+6'), '2026-11-08');
    // The latest Monday strictly before today: last week's on Monday itself.
    assert.equal(scenarioRelativeDate(reference, '$LAST_MONDAY'), offset === 0 ? '2026-11-02' : '2026-11-09');
  }
  // Saturday counts the previous week; just after midnight Rome is already Sunday.
  assert.equal(scenarioRelativeDate(new Date('2026-11-14T22:30:00Z'), '$LAST_SATURDAY'), '2026-11-07');
  assert.equal(scenarioRelativeDate(new Date('2026-11-14T23:30:00Z'), '$LAST_SATURDAY'), '2026-11-14');
  assert.equal(scenarioRelativeDate(new Date('2026-11-15T23:30:00Z'), '$LAST_WEEK_MONDAY'), '2026-11-09');
  // Across the end of daylight saving time and a year boundary.
  assert.equal(scenarioRelativeDate(new Date('2025-10-27T10:00:00Z'), '$LAST_WEEK_MONDAY+6'), '2025-10-26');
  assert.equal(scenarioRelativeDate(new Date('2026-01-01T10:00:00Z'), '$LAST_WEEK_MONDAY'), '2025-12-22');
  assert.equal(scenarioRelativeTimestamp(new Date('2026-11-14T12:00:00Z'), '$LAST_SATURDAYT20:30:00Z'), '2026-11-07T20:30:00Z');
  assert.equal(scenarioRelativeTimestamp(new Date('2026-11-14T12:00:00Z'), '$LAST_WEEK_MONDAY+3T08:00:00Z'), '2026-11-05T08:00:00Z');
  assert.equal(scenarioRelativeTimestamp(new Date('2026-11-14T12:00:00Z'), '2025-10-15T09:00:00Z'), '2025-10-15T09:00:00Z');
  // Unknown or malformed tokens stay unchanged and are rejected by the harness.
  for (const value of ['$LAST_SUNDAY', '$LAST_SATURDAY-1', '$last_saturday', 'LAST_SATURDAY']) assert.equal(scenarioRelativeDate(new Date(), value), value);
  assert.equal(scenarioRelativeTimestamp(new Date(), '$LAST_SUNDAYT10:00:00Z'), '$LAST_SUNDAYT10:00:00Z');
});

test('home-channel notices are detected rather than excluded from replies', () => {
  assert.equal(hasHomeChannelNotice('📬 No home channel is set for Whatsapp. Synthetic notice.'), true);
  assert.equal(hasHomeChannelNotice('Digita /sethome'), true);
  assert.equal(hasHomeChannelNotice('Nessun canale principale impostato'), true);
  assert.equal(hasHomeChannelNotice('Nessuna lezione trovata.'), false);
});

test('responses support optional times, alternatives and forbidden phrases', () => {
  const response = { contains: ['Antonio', 'Rossi'], times: ['09:00'] };
  assert.ok(responseMatches('Antonio Rossi: ore 9:00', response));
  assert.ok(responseMatches('Antonio Rossi alle 9', response));
  assert.equal(responseMatches('Antonio Rossi alle 19:00', response), false);
  assert.equal(responseMatches('Antonio Rossi alle 9:30', response), false);
  assert.ok(responseMatches('Antonio Rossi alle 9:30', { ...response, times: ['09:30'] }));
  assert.equal(responseMatches('Antonio Rossi alle 10', response), false);
  assert.equal(responseMatches('Antonio alle 9', response), false);
  assert.equal(responseMatches('Antonio Rossi alle 9', { ...response, times: ['99:00'] }), false);
  assert.ok(responseMatches('Qual è il cognome?', { contains: [], anyOf: [['cognome', 'nome completo']] }));
  assert.equal(responseMatches('Qual è il giorno?', { contains: [], anyOf: [['cognome', 'nome completo']] }), false);
  assert.ok(responseMatches('Qual è il cognome?', { contains: [], anyOf: [['cognome']], question: true }));
  assert.equal(responseMatches('Il cognome è Rossi.', { contains: [], anyOf: [['cognome']], question: true }), false);
  assert.equal(responseMatches('Confermi Antonio?', { contains: ['Antonio'], excludes: ['confermi'] }), false);
  const noProfile = { contains: ['Ambrogio'], excludes: ['profil', 'account', 'scheda personale', 'registrarti'] };
  assert.ok(responseMatches('Ciao, sono Ambrogio!', noProfile));
  for (const proposal of ['un PROFILO', 'un account', 'una scheda personale', 'registrarti']) {
    assert.equal(responseMatches(`Ciao, sono Ambrogio! Vuoi creare ${proposal}?`, noProfile), false);
  }
  // Lexical exclusions also reject a denial; they are not a semantic classifier.
  assert.equal(responseMatches('Sono Ambrogio, non creo profili.', noProfile), false);
  const grouped = { contains: [], groups: [{ time: '09:00', contains: ['Antonio', 'Lucia'] }, { time: '10:00', contains: ['Elisa'] }] };
  assert.ok(responseMatches('09:00 Antonio e Lucia\n10:00 Elisa', grouped));
  assert.equal(responseMatches('09:00 Antonio ed Elisa\n10:00 Lucia', grouped), false);
  assert.equal(responseMatches('09:00 Antonio e Lucia\n10:30 Elisa', grouped), false);
  const days = { contains: [], dayGroups: [{ day: 'lunedì', groups: [{ time: '09:00', contains: ['Antonio'] }] }, { day: 'venerdì', groups: [{ time: '10:00', contains: ['Lucia'] }] }] };
  assert.ok(responseMatches('Lunedì\n09:00 Antonio\nVenerdì\n10:00 Lucia', days));
  assert.equal(responseMatches('Lunedì\n10:00 Lucia\nVenerdì\n09:00 Antonio', days), false);
  assert.equal(responseMatches('09:00 Antonio\n10:00 Lucia', days), false);
  const repeatedDay = { contains: [], dayGroups: [{ day: 'venerdì', groups: [
    { time: '09:00', contains: ['Antonio'] }, { time: '10:00', contains: ['Lucia'] },
  ] }] };
  assert.ok(responseMatches('Venerdì 09:00 Antonio\nVenerdì 10:00 Lucia', repeatedDay));
  assert.ok(responseMatches('Venerdì\n09:00 Antonio\n10:00 Lucia', repeatedDay));
  assert.equal(responseMatches('Venerdì 09:00 Antonio\nLunedì 10:00 Lucia', repeatedDay), false);
  assert.equal(responseMatches('Venerdì 10:00 Antonio\nVenerdì 09:00 Lucia', repeatedDay), false);
  assert.ok(responseMatches('Inserita il 07/11/2026', { contains: [], date: true }));
  assert.ok(responseMatches('Disattivata il 7 novembre 2026', { contains: [], date: true }));
  assert.equal(responseMatches('Inserita il 07/11', { contains: [], date: true }), false);
  assert.ok(responseMatches('Il 9 novembre e il 16 novembre 2026 alle 19', { contains: [], dates: ['2026-11-09', '2026-11-16'] }));
  assert.ok(responseMatches('09/11/2026 e 2026-11-16', { contains: [], dates: ['2026-11-09', '2026-11-16'] }));
  assert.ok(responseMatches('_09/11/2026_ e *16 novembre 2026*', { contains: [], dates: ['2026-11-09', '2026-11-16'], date: true }));
  assert.equal(responseMatches('Il 9 novembre alle 19', { contains: [], dates: ['2026-11-09', '2026-11-16'] }), false);
  assert.equal(responseMatches('Il 9 novembre 2025', { contains: [], dates: ['2026-11-09'] }), false);
  // Italian ordinal day: «1° settembre», with either the degree or the ordinal sign.
  assert.ok(responseMatches('Inserita il 1° settembre 2025', { contains: [], date: true }));
  assert.ok(responseMatches('Dal 1º settembre 2025 al 15 ottobre 2025', { contains: [], dates: ['2025-09-01', '2025-10-15'] }));
  assert.ok(responseMatches('**1° settembre 2025**', { contains: [], dates: ['2025-09-01'] }));
  assert.equal(responseMatches('11° settembre 2025', { contains: [], dates: ['2025-09-01'] }), false);
  assert.equal(responseMatches('1° settembre 2024', { contains: [], dates: ['2025-09-01'] }), false);
  assert.equal(responseMatches('1° ottobre 2025', { contains: [], dates: ['2025-09-01'] }), false);
  assert.equal(responseMatches('09/11/2025', { contains: [], dates: ['2026-11-09'] }), false);
  const counts = { contains: [], counts: [{ labels: ['presenz'], value: 2 }, { labels: ['attes', 'previst'], value: 4 }] };
  assert.ok(responseMatches('Presenze: 2; lezioni previste: 4', counts));
  assert.ok(responseMatches('Due presenze e quattro lezioni attese', counts));
  assert.ok(responseMatches('2. Dario\n\n2 assenze', { contains: [], counts: [{ labels: ['Dario'], value: 2 }] }));
  assert.ok(responseMatches('Presenze: _2_; lezioni previste: 4', counts));
  assert.equal(responseMatches('Presenze: 3; lezioni previste: 4', counts), false);
  assert.equal(responseMatches('Nel 2025: presenze 3; lezioni previste 4', counts), false);
  assert.equal(responseMatches('Presenze: 12; lezioni previste: 4', counts), false);
  assert.equal(responseMatches('Presenze: 2; lezioni previste: 4', { contains: [], counts: [{ labels: [], value: 2 }] }), false);
});

test('state rejects missing or extra records and wrong attribution, slot, date or activity', () => {
  assert.ok(stateMatches(actual, expected));
  assert.equal(stateMatches({ ...actual, clients: [] }, expected), false);
  assert.equal(stateMatches({ ...actual, rules: [...actual.rules, actual.rules[0]] }, expected), false);
  assert.equal(stateMatches({ ...actual, rules: [{ ...actual.rules[0], authorPhone: '999' }] }, expected), false);
  assert.equal(stateMatches({ ...actual, rules: [{ ...actual.rules[0], active: false }] }, expected), false);
  const inactiveExpected = { ...expected, rules: [{ ...expected.rules[0], deactivation: { authorPhone: '15555550102', authorName: 'Sintetico' } }] };
  assert.equal(stateMatches({ ...actual, rules: [{ ...actual.rules[0], active: false }] }, inactiveExpected), false);
  assert.equal(stateMatches(actual, inactiveExpected), false);
  assert.equal(stateMatches({ ...actual, rules: [{ ...actual.rules[0], hasCreatedAt: false }] }, expected), false);
  assert.equal(stateMatches({ ...actual, rules: [{ ...actual.rules[0], slots: [{ weekday: 4, time: '09:00' }] }] }, expected), false);
  assert.equal(stateMatches({ ...actual, rules: [{ ...actual.rules[0], clients: ['Altro Cliente'] }] }, expected), false);
});

test('consultation snapshots detect changes to rules, clients and deactivation metadata', () => {
  const before = { ...actual, rules: [{ ...actual.rules[0], deactivationReason: 'sintetico', deactivatedAt: '2024-01-15' }] };
  assert.ok(snapshotsMatch(before, structuredClone(before)));
  assert.equal(snapshotsMatch(before, { ...before, clients: [] }), false);
  assert.equal(snapshotsMatch(before, { ...before, rules: [{ ...before.rules[0], active: false }] }), false);
  const changedMetadata = { ...before.rules[0], deactivationReason: 'cambiato' };
  assert.equal(snapshotsMatch(before, { ...before, rules: [changedMetadata] }), false);
  const attendance = { id: '1', client: 'Antonio Rossi', lessonDate: '2025-01-06', time: '19:00', outcome: 'present', authorPhone: '15555550102', authorName: 'Sintetico', createdAt: '2025-01-06T20:00:00Z' };
  const withAttendance = { ...before, attendance: [attendance] };
  assert.ok(snapshotsMatch(withAttendance, structuredClone(withAttendance)));
  assert.equal(snapshotsMatch(withAttendance, { ...withAttendance, attendance: [{ ...attendance, outcome: 'excused_absence' }] }), false);
  assert.equal(snapshotsMatch(withAttendance, { ...withAttendance, attendance: [] }), false);
});

test('deactivated rules require date, authenticated author and nonempty reason', () => {
  const deactivation = { authorPhone: '15555550102', authorName: 'Sintetico' };
  const expectedHistory = { ...expected, rules: [{ ...expected.rules[0], deactivation }] };
  const row = { ...actual.rules[0], active: false, deactivatedAt: '2026-11-07', deactivatedByPhone: deactivation.authorPhone, deactivatedByName: deactivation.authorName, deactivationReason: 'Ha smesso' };
  const state = { ...actual, rules: [row] };
  assert.ok(stateMatches(state, expectedHistory));
  assert.equal(stateMatches(state, expected), false);
  assert.equal(stateMatches(state, { ...expected, rules: [{ ...expected.rules[0], deactivation: { ...deactivation, reasonAnyOf: ['spostat'] } }] }), false);
  for (const change of [{ deactivatedAt: null }, { deactivatedByPhone: '999' }, { deactivatedByName: 'Falso' }, { deactivationReason: '  ' }, { active: true }]) {
    assert.equal(stateMatches({ ...state, rules: [{ ...row, ...change }] }, expectedHistory), false);
  }
});

test('history retains original rows and associations and never changes a prior deactivation', () => {
  const row = { ...actual.rules[0], id: '1', createdAt: '2026-11-01' };
  const before = { ...actual, rules: [row] };
  const stopped = { ...row, active: false, deactivatedAt: '2026-11-07', deactivatedByPhone: '15555550102', deactivatedByName: 'Sintetico', deactivationReason: 'Ha smesso' };
  const after = { ...actual, rules: [stopped] };
  assert.ok(historyPreserved(before, after));
  assert.ok(historyPreserved(after, after));
  assert.equal(historyPreserved(after, { ...after, rules: [] }), false);
  for (const change of [{ text: 'Riscritta' }, { id: '2' }, { createdAt: 'altro' }, { clients: ['Altro Cliente'] }, { slots: [] }, { deactivationReason: 'Altro' }, { deactivatedAt: 'altro' }, { deactivatedByPhone: '999' }, { active: true }]) {
    assert.equal(historyPreserved(after, { ...after, rules: [{ ...stopped, ...change }] }), false);
  }
});

test('multi-client and multi-slot groups allow different decompositions but no missing or duplicate associations', () => {
  const group = { ...expected.rules[0], textContains: [], clients: ['Antonio Rossi', 'Lucia Verdi'], slots: [{ weekday: 1, time: '08:00' }, { weekday: 4, time: '15:00' }], together: true };
  const clients = [...actual.clients, { firstName: 'Lucia', lastName: 'Verdi', authorPhone: '15555550102', authorName: 'Sintetico' }];
  const groups = { clients, rules: [group] };
  const row = { ...actual.rules[0], text: 'Antonio e Lucia insieme lunedì alle 8 e giovedì alle 15', clients: group.clients, slots: group.slots };
  assert.ok(stateMatches({ clients, rules: [row] }, groups));
  const split = group.slots.map((slot) => ({ ...row, slots: [slot] }));
  assert.ok(stateMatches({ clients, rules: split }, groups));
  assert.equal(stateMatches({ clients, rules: split.slice(0, 1) }, groups), false);
  assert.equal(stateMatches({ clients, rules: [...split, split[0]] }, groups), false);
  assert.equal(stateMatches({ clients, rules: [{ ...row, clients: [...row.clients, 'Altro Cliente'] }] }, groups), false);
  assert.equal(stateMatches({ clients, rules: [{ ...row, slots: [...row.slots, row.slots[0]] }] }, groups), false);
  assert.equal(stateMatches({ clients, rules: [{ ...row, text: 'Allenamento lunedì alle 8 e giovedì alle 15' }] }, groups), false);
  assert.equal(stateMatches({ clients, rules: [{ ...row, text: 'Antonio e Lucia insieme lunedì alle 8' }] }, groups), false);
});

test('planned participations are compared in full, stay unchanged unless expected and keep their history', () => {
  const author = { authorPhone: '15555550102', authorName: 'Sintetico' };
  const client = { firstName: 'Lucia', lastName: 'Bianchi', id: '1', createdAt: '2024-01-01T09:00:00Z', ...author };
  const row = { id: '7', client: 'Lucia Bianchi', lessonDate: '2099-01-08', time: '10:00', createdAt: '2026-01-01T09:00:00Z', ...author,
    cancelledAt: null, cancelledByPhone: null, cancelledByName: null, cancellationReason: null };
  const before: ActualState = { clients: [client], rules: [], attendance: [], planned: [] };
  const after: ActualState = { ...before, planned: [row] };
  const expectation = { addedClients: [], attendance: [], planned: [{ ...row }] };
  assert.ok(attendanceScenarioMatches(before, after, expectation));
  assert.equal(attendanceScenarioMatches(before, after, { addedClients: [], attendance: [] }), false, 'an unexpected planned participation is a change');
  assert.ok(attendanceScenarioMatches(after, after, { addedClients: [], attendance: [] }));
  for (const change of [{ lessonDate: '2099-01-09' }, { time: '10:01' }, { authorPhone: '999' }, { authorName: 'Falso' }, { createdAt: '' }, { client: 'Lucia Bianco' }, { cancelledAt: '2026-01-02T09:00:00Z' }]) {
    assert.equal(attendanceScenarioMatches(before, { ...after, planned: [{ ...row, ...change }] }, expectation), false);
  }
  assert.equal(attendanceScenarioMatches(before, { ...after, planned: [row, { ...row, id: '8' }] }, { ...expectation, planned: [row, row] }), false, 'two valid rows for one lesson');
  const cancelled = { ...row, cancelledAt: '2026-01-02T09:00:00Z', cancelledByPhone: '15555550102', cancelledByName: 'Sintetico', cancellationReason: 'non viene più' };
  const cancelledExpected = { addedClients: [], attendance: [], planned: [{ ...row, cancellation: { ...author, reasonAnyOf: ['non viene'] } }] };
  assert.ok(attendanceScenarioMatches(before, { ...after, planned: [cancelled] }, cancelledExpected));
  assert.equal(attendanceScenarioMatches(before, { ...after, planned: [{ ...cancelled, cancelledAt: '2025-01-01T00:00:00Z' }] }, cancelledExpected), false);
  assert.equal(attendanceScenarioMatches(before, { ...after, planned: [{ ...cancelled, cancellationReason: ' ' }] }, cancelledExpected), false);
  assert.ok(historyPreserved(after, { ...after, planned: [cancelled] }));
  assert.equal(historyPreserved(after, { ...after, planned: [] }), false);
  assert.equal(historyPreserved(after, { ...after, planned: [{ ...row, time: '11:00' }] }), false);
  assert.equal(historyPreserved({ ...after, planned: [cancelled] }, { ...after, planned: [{ ...cancelled, cancellationReason: 'riscritto' }] }), false);
  assert.equal(stateMatches({ ...after, clients: [], rules: [] }, { clients: [], rules: [] }), false);
  assert.equal(teacherScenarioMatches({ clients: [], rules: [], planned: [row] }, { teachers: [], rules: [] }, '15555550102', 'Sintetico'), false);
  assert.equal(assignmentScenarioMatches(before, after, { assignments: [], addedTeachers: [] }), false);
});

test('the later start time stays today in Rome and is unavailable near midnight', () => {
  assert.equal(scenarioLaterTime(new Date('2026-07-01T07:30:00Z')), '11:00');
  assert.equal(scenarioLaterTime(new Date('2026-01-15T19:59:00Z')), '22:00');
  assert.equal(scenarioLaterTime(new Date('2026-01-15T21:00:00Z')), null);
  assert.equal(scenarioLaterTime(new Date('2026-01-15T22:30:00Z')), null);
});

test('history replies require the registered author, never the WhatsApp profile name', () => {
  const replies = {
    'disattivazione-esplicita-storico': (author: string) => `Cristina Neri, lunedì alle 08:00: inserita il 08/12/2026 da ${author}; disattivata perché ha smesso.`,
    'aggiornamento-implicito': (author: string) => `Antonio Rossi: venerdì alle 09:00, disattivata il 08/12/2026 da ${author} perché spostata a giovedì alle 09:00.`,
  };
  for (const [id, reply] of Object.entries(replies)) {
    const response = catalog.scenarios.find((scenario) => scenario.id === id)?.turns[2].response;
    assert.ok(response);
    assert.ok(responseMatches(reply('Ottavia Registrata'), response), id);
    for (const wrong of ['Operatore Sintetico', 'Sintetico', 'Operatore Falso', 'Ottavia Registrata (Operatore Sintetico)']) {
      assert.equal(responseMatches(reply(wrong), response), false, `${id}: ${wrong}`);
    }
  }
});

test('no catalog expectation requires the WhatsApp profile name', () => {
  for (const scenario of catalog.scenarios) {
    if (!scenario.profile) continue;
    const profile = scenario.profile;
    const words = [profile, ...profile.split(' ')].map((word) => word.toLowerCase());
    const named = (word: string) => words.includes(word.toLowerCase());
    for (const [index, { response, ...state }] of scenario.turns.entries()) {
      const where = `${scenario.id}, turn ${index + 1}`;
      const groups = [...(response.groups ?? []), ...(response.dayGroups ?? []).flatMap((day) => day.groups ?? [])];
      assert.equal([response.contains, ...groups.map((group) => group.contains)].flat().some(named), false, where);
      assert.equal((response.anyOf ?? []).some((choices) => choices.every(named)), false, where);
      const { message: _, ...expected } = state as { message?: string };
      assert.equal(JSON.stringify(expected).includes(profile), false, where);
    }
  }
});

test('typographic and plain apostrophes are equivalent in texts, expectations and exclusions', () => {
  for (const [text, word] of [['Non c’è nessuno', "c'è"], ["Non c'è nessuno", 'c’è']]) {
    assert.ok(responseMatches(text, { contains: [word] }));
    assert.ok(responseMatches(text, { contains: [], anyOf: [[word]] }));
    assert.ok(responseMatches(`${text} alle 10:00`, { contains: [], groups: [{ time: '10:00', contains: [word] }] }));
    assert.equal(responseMatches(text, { contains: [], excludes: [word] }), false);
  }
  assert.equal(responseMatches('Non ce nessuno', { contains: ["c'e"] }), false);
});

test('a whole hour followed by a full stop is recognized, other times are not', () => {
  const at = (text: string, time = '10:00') => responseMatches(text, { contains: [], times: [time] });
  for (const text of ['Antonio si allena alle 10.', 'Alle 10. Confermi?', 'Alle 10.\nA domani', '*Venerdì alle 10.*', '(alle 10.)', 'Alle 10.00.', 'Alle 9 e alle 10.']) assert.ok(at(text), text);
  assert.ok(at('Venerdì alle 9.', '09:00'));
  assert.ok(at('Venerdì alle 09.', '09:00'));
  for (const text of ['Alle 10.30', 'Alle 10.30.', 'Alle 10:15', 'Alle 10:15.', 'Alle 10.5', 'Alle 110.', 'Alle 8:10.', 'Alle 8.10.', 'Il 7/10.', '10. Mario', 'Elenco:\n10. Mario', 'Alle 9.']) assert.equal(at(text), false, text);
  assert.equal(at('Alle 10.', '10:30'), false);
  assert.equal(at('Alle 10.', '00:00'), false);
  const row = actual.rules[0];
  assert.ok(stateMatches({ ...actual, rules: [{ ...row, text: 'Antonio Rossi si allena il venerdì alle 9.' }] }, expected));
  for (const hour of ['9.30.', '9:15.', '10.']) {
    assert.equal(stateMatches({ ...actual, rules: [{ ...row, text: `Antonio Rossi si allena il venerdì alle ${hour}` }] }, expected), false);
  }
});
