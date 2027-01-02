import { robotsRules } from "@/lib/searchRules";
import { siteUrl } from "@/lib/siteUrl";

export default function robots() {
  return robotsRules(process.env, siteUrl());
}
