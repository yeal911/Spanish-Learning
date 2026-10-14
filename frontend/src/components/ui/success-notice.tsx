/** 成功提示横幅（message 由调用方传 i18n 后的文案）。 */
export function SuccessNotice({ message }: { message: string }) {
  return <p className="rounded-lg bg-success-50 px-3 py-2 text-sm text-success-700">{message}</p>;
}
