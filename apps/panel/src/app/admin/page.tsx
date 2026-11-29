import { redirect } from "next/navigation";
import { requirePlatformAdmin } from "@/lib/panel-access";

export default async function AdminPage() {
  await requirePlatformAdmin();
  redirect("/admin/sites");
}
