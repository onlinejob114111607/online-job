-- صلاحيات الموظف لكل شاشة: يحددها المالك. null = الافتراضي حسب الدور.
alter table profiles add column permissions jsonb
  check (permissions is null or jsonb_typeof(permissions) = 'array');
