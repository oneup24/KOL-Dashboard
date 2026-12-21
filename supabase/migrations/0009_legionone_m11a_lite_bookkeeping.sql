-- M11A — Lite Bookkeeping: expense category, receipt date & widened ledger checks.
-- Additive and idempotent. No existing migration is modified.

begin;

-- Widen category check to include general_expense
alter table public.settlements_ledger
  drop constraint if exists settlements_ledger_category_check;
alter table public.settlements_ledger
  add constraint settlements_ledger_category_check
  check (category in ('kol_payout', 'staff_payout', 'supplier_bill', 'client_invoice', 'general_expense'));

-- Widen entity_type check to include expense
alter table public.settlements_ledger
  drop constraint if exists settlements_ledger_entity_type_check;
alter table public.settlements_ledger
  add constraint settlements_ledger_entity_type_check
  check (entity_type in ('kol', 'client', 'supplier', 'staff', 'expense'));

-- Add operational expense taxonomy + receipt date
alter table public.settlements_ledger
  add column if not exists expense_category text
    check (
      expense_category in (
        'rent',
        'marketing',
        'software',
        'transport',
        'utilities',
        'professional_fees',
        'office',
        'other'
      )
      or expense_category is null
    ),
  add column if not exists receipt_date date;

commit;
