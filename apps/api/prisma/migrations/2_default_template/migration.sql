-- Varsayılan (sistem üretimi) şablon işareti: silinemez/düzenlenemez şablonlar.
ALTER TABLE "dashboard_templates" ADD COLUMN IF NOT EXISTS "isDefault" BOOLEAN NOT NULL DEFAULT false;
