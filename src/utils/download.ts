/** Saves text as a file through the browser's download */
export const downloadText = (
  filename: string,
  text: string,
  type = "text/csv"
) => {
  const blob = new Blob([text], { type });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  URL.revokeObjectURL(link.href);
};

export const today = () => new Date().toISOString().split("T")[0];
