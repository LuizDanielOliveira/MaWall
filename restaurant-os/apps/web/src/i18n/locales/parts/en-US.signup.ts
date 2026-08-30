import type { SignupResource } from "./pt-BR.signup";

/** English (US) — mesma arvore de chaves de pt-BR.signup. */
const enUSSignup: SignupResource = {
  signup: {
    title: "Create your restaurant's account",
    subtitle:
      "Three details and you are done. The activation invite arrives in your inbox; plan and trial period come already set up.",
    restaurantLabel: "Restaurant name",
    restaurantPlaceholder: "Corner Bistro",
    ownerLabel: "Your name",
    ownerPlaceholder: "Maria Oliveira",
    emailLabel: "Your email",
    emailPlaceholder: "you@yourrestaurant.com",
    emailHint: "This is where the activation invite goes.",
    emailInvalid: "Enter a valid email — that is how the invite reaches you.",
    nameHint: "Use between 2 and 80 characters.",
    submit: "Create my account",
    submitting: "Sending…",
    legal:
      "No card required now. The account starts on a trial period and you decide later.",
    haveAccount: "Already have an account?",
    goToLogin: "Sign in",
    sentTitle: "Request received",
    sentBody:
      "If the details are correct, the activation invite reaches {{email}} within a few minutes.",
    sentNote:
      "The account only becomes usable after you open the invite and set your password. Cannot find the email? Check the spam folder.",
    errors: {
      closed:
        "Self-serve signup has not opened yet. Talk to us to create your account — this page stays here for when it does.",
      tooMany:
        "Too many attempts in a row from this location. Wait a few minutes and try again.",
      keyReused:
        "These details changed mid-send. Check the form and submit again.",
      race: "There was a simultaneous request for these details. Try again in a moment.",
      invalid: "Check the fields: some detail was not accepted.",
      unexpected:
        "Could not send right now. Try again in a moment — nothing was created.",
    },
  },
};

export default enUSSignup;
