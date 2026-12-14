-- رقم الطاولة للطلبات المستقلة (بدون جهاز)، ويُنسخ إلى الفاتورة لطباعته.
-- يضبطه السيرفر فقط (addOrder / pay) — لا صلاحيات كتابة مباشرة للعميل.
alter table orders add column table_number text
  check (table_number is null or char_length(table_number) between 1 and 20);
alter table invoices add column table_number text
  check (table_number is null or char_length(table_number) between 1 and 20);
