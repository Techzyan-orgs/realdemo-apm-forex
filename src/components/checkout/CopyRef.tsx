import { CopyButton } from "@/components/ui/CopyButton";

export function CopyRef({ value }: { value: string }) {
  return <CopyButton value={value} label={`Copy order ID ${value}`} />;
}
