-- شعار المحل: bucket عام "logos" بالمسار {tenantId}/{file} — يظهر على شاشات التلفزيون عند انتهاء الوقت.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('logos', 'logos', true, 2097152, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

create policy logos_upload on storage.objects for insert to authenticated with check (
  bucket_id = 'logos'
  and (storage.foldername(name))[1] = app.tenant_id()::text
  and app.is_owner(app.tenant_id())
);
