import type { Metadata } from "next";

import { ArtisanCabinetDashboard } from "@/components";

export const metadata: Metadata = {
  title: "Кабінет майстра",
  description:
    "Робочий простір майстерні на Life-MP: редагування профілю, чернетки виробів і послуг, подання на модерацію.",
  robots: { index: false, follow: false },
};

export default function ArtisanCabinetPage() {
  return <ArtisanCabinetDashboard />;
}
