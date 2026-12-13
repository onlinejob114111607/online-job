-- الباقات الافتراضية (القسم 8). المبالغ بالقرش. تُعدَّل لاحقًا من لوحة الأدمن.
insert into plans (id, name, display_name, price_monthly_piasters, price_yearly_piasters, limits, features, active) values
('starter', 'starter', 'ستارتر', 30000, 300000,
 '{"maxDevices": 6, "maxUsers": 2, "maxBranches": 1}',
 '{"inventory": false, "vip": false, "shifts": false, "fullReports": false, "multiBranch": false, "ownerApp": false, "loyalty": false, "printing": false, "smartControl": false}',
 true),
('pro', 'pro', 'برو', 60000, 600000,
 '{"maxDevices": 15, "maxUsers": 5, "maxBranches": 1}',
 '{"inventory": true, "vip": true, "shifts": true, "fullReports": true, "multiBranch": false, "ownerApp": false, "loyalty": false, "printing": false, "smartControl": false}',
 true),
('business', 'business', 'بيزنس', 100000, 1000000,
 '{"maxDevices": null, "maxUsers": null, "maxBranches": 10}',
 '{"inventory": true, "vip": true, "shifts": true, "fullReports": true, "multiBranch": true, "ownerApp": true, "loyalty": true, "printing": true, "smartControl": true}',
 true)
on conflict (id) do nothing;
