-- ÜYE rolü: üniversite verilerini GÖRÜNTÜLEYEBİLİR (yayınlanan panolar,
-- karşılaştırma) ama yönetemez. Katılımcı hiçbir veri göremez.
ALTER TYPE "MembershipRole" ADD VALUE IF NOT EXISTS 'MEMBER';
