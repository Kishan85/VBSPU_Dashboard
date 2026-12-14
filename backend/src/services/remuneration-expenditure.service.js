const copyScanService = require('./copy-scan-status.service');
const examScheduleService = require('./exam-schedule.service');

/**
 * Evaluation expenditure overview.
 *
 * Total Budget     = Exam Schedule (All dates) UG copies × ₹20 + PG copies × ₹25
 * Actual Spend     = received-after-eval UG×20 + PG×25 (live evaluated copies)
 * Total Paid       = payment-list RemunerationUG + RemunerationPG (copy rem only)
 * Pending Payment  = max(0, Actual − Paid)
 * Budget Balance   = Budget − Actual
 *
 * DA (formula):
 *   UG DA = (UG copies / 125) × ₹540
 *   PG DA = (PG copies / 100) × ₹540
 * Applied on schedule copies (budget DA) and evaluated copies (actual DA).
 *
 * Reused by VC remuneration drill-down and Remuneration Summary.
 */

const UG_RATE = 20;
const PG_RATE = 25;
const DA_RATE = 540;
const UG_DA_COPIES_PER_UNIT = 125;
const PG_DA_COPIES_PER_UNIT = 100;
const DEFAULT_YEAR = '2027';

const num = (v) => Number(v) || 0;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** UG DA = copies/125 × 540 · PG DA = copies/100 × 540 */
const daFromCopies = (ugCopies, pgCopies) => {
  const daUg = round2((num(ugCopies) / UG_DA_COPIES_PER_UNIT) * DA_RATE);
  const daPg = round2((num(pgCopies) / PG_DA_COPIES_PER_UNIT) * DA_RATE);
  return { daUg, daPg, daTotal: round2(daUg + daPg) };
};

const emptyExpenditure = () => ({
  ugRate: UG_RATE,
  pgRate: PG_RATE,
  daRate: DA_RATE,
  ugDaCopiesPerUnit: UG_DA_COPIES_PER_UNIT,
  pgDaCopiesPerUnit: PG_DA_COPIES_PER_UNIT,
  copies: {
    codedUg: 0,
    codedPg: 0,
    scheduleUg: 0,
    schedulePg: 0,
    evaluatedUg: 0,
    evaluatedPg: 0,
    examDatesTotal: 0,
  },
  totalBudget: 0,
  actualExpenditure: 0,
  totalPaid: 0,
  pendingPayment: 0,
  budgetBalance: 0,
  utilizationPct: 0,
  breakdown: {
    budgetUg: 0,
    budgetPg: 0,
    actualUg: 0,
    actualPg: 0,
    paidUg: 0,
    paidPg: 0,
    budgetDaUg: 0,
    budgetDaPg: 0,
    budgetDa: 0,
    actualDaUg: 0,
    actualDaPg: 0,
    actualDa: 0,
  },
  notes: {
    budgetSource:
      'Exam Schedule (All exam dates) paper copies × rates (UG×₹20 + PG×₹25). Papers with 0 copies excluded.',
    actualSource:
      'Real-time evaluated copies (Lot_Allotment DateReceived / receivedAfterEval) × rates.',
    daSource: 'UG DA = UG copies ÷ 125 × ₹540 · PG DA = PG copies ÷ 100 × ₹540',
    paidSource:
      'Proc_ExaminerPaymentList copy remuneration (Remuneration UG+PG) only — excludes DA/TA included in Gross Amount.',
  },
});

/** Sum UG/PG copies from Exam Schedule (All dates), skipping 0-copy papers. */
const scheduleCopyTotals = async (year) => {
  const schedule = await examScheduleService.getSchedule({
    year,
    date: 'all',
    level: 'all',
  });
  let scheduleUg = 0;
  let schedulePg = 0;
  const dates = new Set();
  for (const row of schedule.rows || []) {
    const copies = num(row.totalStudents);
    if (copies <= 0) continue;
    const level = String(row.level || '').toUpperCase();
    if (level === 'UG') scheduleUg += copies;
    else if (level === 'PG') schedulePg += copies;
    if (row.examDate) dates.add(String(row.examDate).slice(0, 10));
  }
  return {
    scheduleUg,
    schedulePg,
    examDatesTotal: dates.size,
    available: schedule.available !== false,
  };
};

/**
 * @param {{ year?: string, paidRows?: Array<{ remunerationUg?: number, remunerationPg?: number }> }} opts
 */
const buildExpenditureOverview = async ({ year = DEFAULT_YEAR, paidRows = [] } = {}) => {
  const y = String(year || DEFAULT_YEAR).trim() || DEFAULT_YEAR;
  const [ugPipe, pgPipe, schedule] = await Promise.all([
    copyScanService.getStatus({ year: y, level: 'ug' }),
    copyScanService.getStatus({ year: y, level: 'pg' }),
    scheduleCopyTotals(y),
  ]);

  const scheduleUg = num(schedule.scheduleUg);
  const schedulePg = num(schedule.schedulePg);
  const evaluatedUg = num(ugPipe?.stages?.receivedAfterEval);
  const evaluatedPg = num(pgPipe?.stages?.receivedAfterEval);

  const budgetUg = scheduleUg * UG_RATE;
  const budgetPg = schedulePg * PG_RATE;
  const actualUg = evaluatedUg * UG_RATE;
  const actualPg = evaluatedPg * PG_RATE;

  let paidUg = 0;
  let paidPg = 0;
  for (const r of paidRows) {
    paidUg += num(r.remunerationUg);
    paidPg += num(r.remunerationPg);
  }

  const budgetDa = daFromCopies(scheduleUg, schedulePg);
  const actualDa = daFromCopies(evaluatedUg, evaluatedPg);

  const totalBudget = round2(budgetUg + budgetPg);
  const actualExpenditure = round2(actualUg + actualPg);
  const totalPaid = round2(paidUg + paidPg);
  const pendingPayment = round2(Math.max(0, actualExpenditure - totalPaid));
  const budgetBalance = round2(totalBudget - actualExpenditure);
  const utilizationPct = totalBudget > 0 ? round2((actualExpenditure / totalBudget) * 100) : 0;

  return {
    ...emptyExpenditure(),
    copies: {
      codedUg: scheduleUg,
      codedPg: schedulePg,
      scheduleUg,
      schedulePg,
      evaluatedUg,
      evaluatedPg,
      examDatesTotal: num(schedule.examDatesTotal),
    },
    totalBudget,
    actualExpenditure,
    totalPaid,
    pendingPayment,
    budgetBalance,
    utilizationPct,
    breakdown: {
      budgetUg: round2(budgetUg),
      budgetPg: round2(budgetPg),
      actualUg: round2(actualUg),
      actualPg: round2(actualPg),
      paidUg: round2(paidUg),
      paidPg: round2(paidPg),
      budgetDaUg: budgetDa.daUg,
      budgetDaPg: budgetDa.daPg,
      budgetDa: budgetDa.daTotal,
      actualDaUg: actualDa.daUg,
      actualDaPg: actualDa.daPg,
      actualDa: actualDa.daTotal,
    },
  };
};

module.exports = {
  UG_RATE,
  PG_RATE,
  DA_RATE,
  UG_DA_COPIES_PER_UNIT,
  PG_DA_COPIES_PER_UNIT,
  daFromCopies,
  emptyExpenditure,
  buildExpenditureOverview,
};
