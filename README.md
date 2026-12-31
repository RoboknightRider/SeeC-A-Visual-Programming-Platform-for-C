## Run Locally

**Prerequisites:**  Node.js, and Python 3.10 or newer for the tutor (setup in [rag/README.md](rag/README.md); without it the app runs with written hints only)

1. Install dependencies:
   `npm install`
2. Set up a portable gcc in the directory if its not already in environment variable path 
3. Set the `GEMINI_API_KEY` in [.env]
4. Add local model gguf within models folder and name it seec-tutor.gguf
5. Run the app:
   `npm run dev`
