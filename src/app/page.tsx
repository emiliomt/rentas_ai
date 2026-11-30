import { redirect } from "next/navigation";

// El middleware ya redirige "/" según rol; esto cubre cualquier caso residual.
export default function Home() {
  redirect("/login");
}
