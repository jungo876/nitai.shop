import { loadHome } from "@/server/storefront";
import HomeClient from "./HomeClient";

export const revalidate = 300;

export default async function HomePage() {
  return <HomeClient initial={await loadHome()} />;
}
