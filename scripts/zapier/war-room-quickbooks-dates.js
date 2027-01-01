// Frontlines Hub - QuickBooks expenses (War Room): the dates the reports cover.
//
// A Code by Zapier step (Run Javascript), step 2 of both QuickBooks Zaps:
// "Frontlines Hub - Daily Pull of QuickBooks Expenses (War Room)" and
// "Frontlines Hub - On-Demand Pull of QuickBooks Expenses (War Room)".
// The three QuickBooks API Request steps after it take start_date and
// end_date from this step, in place of date_macro = This Fiscal Year.
//
// January 1 of last year through December 31 of this year, by the calendar
// in Florida. Last year's books are still being finished in the new year,
// so they keep being read again (Jeff, 2027-01-01); the hub replaces the
// months a report covers and leaves out the ones that haven't begun.
// No input data and nothing secret.

const year = Number(
  new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric' }).format(new Date())
);
output = { start_date: (year - 1) + '-01-01', end_date: year + '-12-31' };
