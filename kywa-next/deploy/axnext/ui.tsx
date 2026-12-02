import {createRoot} from "react-dom/client";
import Home from "../../frontend/app/page";
import {brandVariables} from "../../frontend/app/brand";

Object.entries(brandVariables).forEach(([key, value]) => {
  document.documentElement.style.setProperty(key, String(value));
});
const root = document.getElementById("kywa");
if (root) createRoot(root).render(<Home />);
