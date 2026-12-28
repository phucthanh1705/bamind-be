if (process.env.NODE_ENV !== "test") throw new Error("Test fixture only");
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  if (url !== "https://api.openai.com/v1/responses")
    return originalFetch(url, options);
  const request = JSON.parse(options.body);
  const output = request.instructions.startsWith("Classify")
    ? { relevant: true }
    : {
        suggestions: [
          {
            title: "Review the design",
            summary: "Review the selected note",
            suggestedKind: "next_step",
            criteria: ["Review completed"],
          },
        ],
      };
  return new Response(
    JSON.stringify({
      status: "completed",
      output: [
        {
          type: "message",
          content: [{ type: "output_text", text: JSON.stringify(output) }],
        },
      ],
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
};
