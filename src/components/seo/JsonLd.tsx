import { jsonLdText } from "@/lib/jsonLd";

export const JsonLd = ({ data }: { data: object }) => <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdText(data) }} />;
