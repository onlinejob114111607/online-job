/** كل النصوص الظاهرة للمستخدم. */
export const ar = {
  appName: 'PlayDesk',
  devices: {
    title: 'الأجهزة',
    status: {
      available: 'متاح',
      busy: 'مشغول',
      reserved: 'محجوز',
      maintenance: 'صيانة',
    },
    elapsed: 'الوقت',
    cost: 'التكلفة',
    remaining: 'المتبقي',
  },
  playMode: { single: 'فردي', multi: 'جماعي' },
  phase0: {
    banner: 'المرحلة 0 — معاينة محرك التسعير (بيانات تجريبية، بدون Firebase)',
  },
} as const;
