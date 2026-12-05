CREATE TEMP TABLE saved_obligation_allocations AS SELECT * FROM obligation_allocations;
--> statement-breakpoint
DROP TABLE obligation_allocations;
--> statement-breakpoint
CREATE TABLE __new_obligation_payments (
  id text PRIMARY KEY NOT NULL,
  obligation_id text NOT NULL REFERENCES obligations(id),
  request_key text NOT NULL,
  request_payload text NOT NULL,
  paid_date text NOT NULL,
  amount_cents integer NOT NULL,
  transaction_id text REFERENCES transactions(id),
  origin text NOT NULL,
  reversed_at text
);
--> statement-breakpoint
INSERT INTO __new_obligation_payments
  (id, obligation_id, request_key, request_payload, paid_date, amount_cents, transaction_id, origin, reversed_at)
SELECT id, obligation_id, request_key, request_payload, paid_date, amount_cents, transaction_id, origin, reversed_at
FROM obligation_payments;
--> statement-breakpoint
DROP TABLE obligation_payments;
--> statement-breakpoint
ALTER TABLE __new_obligation_payments RENAME TO obligation_payments;
--> statement-breakpoint
CREATE UNIQUE INDEX uq_obligation_payment_request ON obligation_payments (obligation_id, request_key);
--> statement-breakpoint
CREATE TABLE obligation_allocations (
  payment_id text NOT NULL REFERENCES obligation_payments(id),
  installment_number integer NOT NULL,
  amount_cents integer NOT NULL
);
--> statement-breakpoint
INSERT INTO obligation_allocations (payment_id, installment_number, amount_cents)
SELECT payment_id, installment_number, amount_cents FROM saved_obligation_allocations;
--> statement-breakpoint
DROP TABLE saved_obligation_allocations;
--> statement-breakpoint
CREATE UNIQUE INDEX uq_obligation_allocation ON obligation_allocations (payment_id, installment_number);
