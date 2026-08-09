/**
 * twrnc palette — mirrors web/src/app.css CSS variables so both clients share
 * one visual identity (spark orange accent, dark rail, cream sidebar tones).
 */
module.exports = {
  theme: {
    extend: {
      colors: {
        accent: "#E8590C",
        "accent-hover": "#D1500A",
        "accent-soft": "#FDEADD",
        "accent-softer": "#FEF4EC",
        rail: "#1D1B26",
        "rail-item": "#34313F",
        "rail-item-hover": "#454152",
        ink: "#1D1C1A",
        "ink-2": "#3F3D38",
        muted: "#6F6B62",
        faint: "#A7A399",
        line: "#E5E2DB",
        "line-soft": "#EFECE6",
        paper: "#FFFFFF",
        sidebar: "#F8F6F2",
        hoverbg: "#F4F1EC",
        green: "#2F9E44",
        danger: "#C92A2A",
      },
    },
  },
};
