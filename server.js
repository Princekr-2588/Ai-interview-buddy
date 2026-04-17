
import express from "express";
import dotenv from "dotenv";
import cors from "cors";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import jwt, { decode } from "jsonwebtoken";
import { GoogleGenerativeAI } from "@google/generative-ai";


dotenv.config();
const app = express();
const PORT = process.env.PORT || 5000;

// 🧩 Middleware
app.use(cors());
app.use(express.json());
// ⚙️ MongoDB Connection
mongoose
  .connect(process.env.MONGO_URI, {
    useNewUrlParser: true,
    useUnifiedTopology: true,
  })
  .then(() => console.log("✅ MongoDB Connected"))
  .catch((err) => console.error("❌ MongoDB Connection Error:", err.message));

// ⚙️ Initialize Gemini Model once (not inside route)
// Use the correct model name from /models output
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
// const model = genAI.getGenerativeModel({ model: "models/gemini-1.5-flash" });
// ✅ Alternative newer one (if you want better version):
const model = genAI.getGenerativeModel({ model: "models/gemini-2.5-flash" });





// ===================== 🧠 Mongoose Schemas =====================
 const userSchema = new mongoose.Schema({
  name: String,
  email: { type: String, unique: true },
  password: String,
});


const chatSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    category: String,
    skills: [String],
    chatHistory: [
      {
        role: String, // "user" or "ai"
        message: String,
        feedback: String,
        timestamp: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true } // <-- auto adds createdAt & updatedAt
);





const User = mongoose.model("User", userSchema);
const Chat = mongoose.model("Chat", chatSchema);

// ===================== 🔐 Authentication Middleware =====================
const auth = async (req, res, next) => {
  try {
    const token = req.header("Authorization")?.replace("Bearer ", "");
    if (!token) return res.status(401).json({ error: "Access denied" });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.userId = decoded.id;
    next();
  } catch {
    res.status(401).json({ error: "Invalid token" });
  }
};

// ===================== 👤 Auth Routes =====================

// ✅ Register
app.post("/api/auth/signup", async (req, res) => {
  try {
    const { name, email, password } = req.body;
 console.log("Signup attempt:", name, email, password);

    const existing = await User.findOne({ email });
    if (existing) return res.status(400).json({ error: "Email already exists" });

    const hashed = await bcrypt.hash(password, 10);
    const newUser = await User.create({ name, email, password: hashed });
    res.json({ message: "User registered successfully", userId: newUser._id });
  } catch (err) {
    res.status(500).json({ error: "Registration failed" });
  }
});

// ✅ Login
app.post("/api/auth/login", async (req, res) => {

  try {
    const { email, password } = req.body;
    const user = await User.findOne({ email });
    if (!user) return res.status(400).json({ error: "User not found" });

    const valid = await bcrypt.compare(password, user.password);
    if (!valid) return res.status(400).json({ error: "Invalid credentials" });
    const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: "1d" });

  return  res.json({ token, user: { id: user._id, name: user.name, email: user.email } });
  } catch (err) {

    res.status(500).json({ error: "Login failed" });
  }
});












/**
 * ✅ Route 1: Start Interview
 */

app.post("/api/interview/start", async (req, res) => {
  try {
    const { selectedCategory, selectedSkills } = req.body;

    if (!selectedCategory && (!selectedSkills || selectedSkills.length === 0)) {
      return res.status(400).json({ error: "Please provide a category or skills" });
    }

    const categoryText = selectedCategory
      ? `${selectedCategory} interview`
      : "general interview";

    const skillsText =
      selectedSkills && selectedSkills.length > 0
        ? `focused on ${selectedSkills.join(", ")}`
        : "based on general interview topics";

    const prompt = `
    You are an expert AI interviewer conducting a ${categoryText}.
    Start the interview in a professional but friendly tone.
    Ask the first question ${skillsText}.
    Avoid greetings — start directly with the question.
    `;

    const result = await model.generateContent(prompt);
    const question = result.response.text().trim();

    // ✅ Save first question in DB
    try {
      const token = req.headers.authorization?.replace("Bearer ", "");
      if (!token) {
        return res.status(401).json({ error: "Unauthorized: Missing token" });
      }

      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      const userId = decoded.id;
           console.log("Decoded userId:", userId);
      await Chat.findOneAndUpdate(
        {
          userId,
          category: selectedCategory || "General",
        },
        {
          $setOnInsert: { skills: selectedSkills || [] },
          $push: {
            chatHistory: {
              role: "ai",
              message: question,
              feedback: null,
            },
          },
        },
        { upsert: true, new: true }
      );
    } catch (err) {
      console.error("❌ Error saving first question:", err.message);
    }

    res.json({ question });
  } catch (error) {
    console.error("❌ Error in /api/interview/start:", error.message);
    res.status(500).json({ error: "Failed to generate interview question" });
  }
});





// app.post("/api/interview/start", async (req, res) => {
//   try {
//     const { selectedCategory, selectedSkills } = req.body;

//     if (!selectedCategory && (!selectedSkills || selectedSkills.length === 0)) {
//       return res.status(400).json({ error: "Please provide a category or skills" });
//     }

//     const categoryText = selectedCategory
//       ? `${selectedCategory} interview`
//       : "general interview";

//     const skillsText =
//       selectedSkills && selectedSkills.length > 0
//         ? `focused on ${selectedSkills.join(", ")}`
//         : "based on general interview topics";

//     const prompt = `
//     You are an expert AI interviewer conducting a ${categoryText}.
//     Start the interview in a professional but friendly tone.
//     Ask the first question ${skillsText}.
//     Avoid greetings — start directly with the question.
//     `;

//     const result = await model.generateContent(prompt);
//     const question = result.response.text().trim();
         
//     // console.log("✅ Generated first question:", question);
//     res.json({ question });
//   } catch (error) {
//     console.error("❌ Error in /api/interview/start:", error.message);
//     res.status(500).json({ error: "Failed to generate interview question" });
//   }
// });

/**
 * ✅ Route 2: Next Question + Feedback
 */

app.post("/api/interview/next", async (req, res) => {
  try {
    const { question, answer, selectedCategory, selectedSkills } = req.body;

    if (!question || !answer) {
      return res.status(400).json({ error: "Missing question or answer" });
    }

    const categoryText = selectedCategory
      ? `${selectedCategory} interview`
      : "general interview";

    const skillsText =
      selectedSkills && selectedSkills.length > 0
        ? `related to ${selectedSkills.join(", ")}`
        : "based on general knowledge or communication";

    const prompt = `
    You are an AI interviewer conducting a ${categoryText}.
    The candidate has skills ${skillsText}.
    The last question was: "${question}"
    The candidate answered: "${answer}"

    Your task:
    1. Give short, honest feedback (1–2 sentences).
    2. Ask the next question naturally.

    Return ONLY JSON:
    {
      "feedback": "Your feedback here.",
      "nextQuestion": "Next interview question here."
    }
    `;

    const result = await model.generateContent(prompt);
    const text = result.response.text();

    const jsonMatch = text.match(/{[\s\S]*}/);
    let aiResponse;

    try {
      aiResponse = jsonMatch ? JSON.parse(jsonMatch[0]) : null;
    } catch {
      aiResponse = { feedback: "Could not parse AI feedback.", nextQuestion: "" };
    }

    if (!aiResponse.nextQuestion) {
      aiResponse.nextQuestion =
        "Let's continue — tell me about a challenge you’ve solved recently.";
    }

    // ✅ Save chat in database
    // if (req.headers.authorization) {
      try {
        const token = req.headers.authorization.replace("Bearer ", "");
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        const userId = decoded.id; // ✅ fix here
        
        await Chat.findOneAndUpdate(
          {
            userId,
            category: selectedCategory || "General",
          },
          {
            $push: {
              chatHistory: {
                $each: [
                  { role: "user", message: answer },
                  {
                    role: "ai",
                    message: aiResponse.nextQuestion,
                    feedback: aiResponse.feedback,
                  },
                ],
              },
            },
            $setOnInsert: { skills: selectedSkills || [] },
          },
          { upsert: true, new: true }
        );
      } catch (err) {
        console.error("❌ Error saving chat:", err.message);
      }
    // }

    res.json(aiResponse);
  } catch (error) {
    console.error("❌ Error in /api/interview/next:", error.message);
    res.status(500).json({ error: "Failed to process interview flow" });
  }
});


// ✅ Get Interview History

app.get("/api/chat/history", auth, async (req, res) => {

  try {
    const chats = await Chat.find({ userId: req.userId }).sort({ createdAt: -1 });
    res.json(chats);
  } catch (error) {
    console.error("Error fetching history:", error);
    res.status(500).json({ error: "Failed to fetch history" });
  }
});

app.get("/api/chat/:id", auth, async (req, res) => {
  try {
    const chat = await Chat.findOne({ _id: req.params.id, userId: req.userId });
    if (!chat) return res.status(404).json({ error: "Chat not found" });
    res.json(chat);
  } catch (err) {
    console.error("❌ Error fetching chat:", err.message);
    res.status(500).json({ error: "Failed to fetch chat details" });
  }
});



// 🌐 Default route
app.get("/", (req, res) => {
  res.send("🎯 Free AI Interview Backend (Gemini) Running Successfully!");
});

// 🔍 List available models


// 🚀 Start server
app.listen(PORT, () => {
  console.log(`✅ Server running on port ${PORT}`);
});







































// import express from "express";
// import dotenv from "dotenv";
// import cors from "cors";
// import mongoose from "mongoose";
// import bcrypt from "bcryptjs";
// import jwt from "jsonwebtoken";
// import { GoogleGenerativeAI } from "@google/generative-ai";


// dotenv.config();
// const app = express();
// const PORT = process.env.PORT || 5000;

// // 🧩 Middleware
// app.use(cors());
// app.use(express.json());
// // ⚙️ MongoDB Connection
// mongoose
//   .connect(process.env.MONGO_URI, {
//     useNewUrlParser: true,
//     useUnifiedTopology: true,
//   })
//   .then(() => console.log("✅ MongoDB Connected"))
//   .catch((err) => console.error("❌ MongoDB Connection Error:", err.message));

// // ⚙️ Initialize Gemini Model once (not inside route)
// // Use the correct model name from /models output
// const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
// // const model = genAI.getGenerativeModel({ model: "models/gemini-1.5-flash" });
// // ✅ Alternative newer one (if you want better version):
// const model = genAI.getGenerativeModel({ model: "models/gemini-2.5-flash" });





// // ===================== 🧠 Mongoose Schemas =====================
// const userSchema = new mongoose.Schema({
//   name: String,
//   email: { type: String, unique: true },
//   password: String,
// });

// const chatSchema = new mongoose.Schema({
//   userId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
//   category: String,
//   skills: [String],
//   chatHistory: [
//     {
//       role: String, // "user" or "ai"
//       message: String,
//       timestamp: { type: Date, default: Date.now },
//     },
//   ],
//   createdAt: { type: Date, default: Date.now },
// });

// const User = mongoose.model("User", userSchema);
// const Chat = mongoose.model("Chat", chatSchema);

// // ===================== 🔐 Authentication Middleware =====================
// const auth = async (req, res, next) => {
//   try {
//     const token = req.header("Authorization")?.replace("Bearer ", "");
//     if (!token) return res.status(401).json({ error: "Access denied" });

//     const decoded = jwt.verify(token, process.env.JWT_SECRET);
//     req.userId = decoded.id;
//     next();
//   } catch {
//     res.status(401).json({ error: "Invalid token" });
//   }
// };

// // ===================== 👤 Auth Routes =====================

// // ✅ Register
// app.post("/api/auth/signup", async (req, res) => {
//   try {
//     const { name, email, password } = req.body;
//  console.log("Signup attempt:", name, email, password);

//     const existing = await User.findOne({ email });
//     if (existing) return res.status(400).json({ error: "Email already exists" });

//     const hashed = await bcrypt.hash(password, 10);
//     const newUser = await User.create({ name, email, password: hashed });
//     res.json({ message: "User registered successfully", userId: newUser._id });
//   } catch (err) {
//     res.status(500).json({ error: "Registration failed" });
//   }
// });

// // ✅ Login
// app.post("/api/auth/login", async (req, res) => {

//   try {
//     const { email, password } = req.body;
//     const user = await User.findOne({ email });
//     if (!user) return res.status(400).json({ error: "User not found" });

//     const valid = await bcrypt.compare(password, user.password);
//     if (!valid) return res.status(400).json({ error: "Invalid credentials" });
//     const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: "1d" });

//   return  res.json({ token, user: { id: user._id, name: user.name, email: user.email } });
//   } catch (err) {

//     res.status(500).json({ error: "Login failed" });
//   }
// });












// /**
//  * ✅ Route 1: Start Interview
//  */
// app.post("/api/interview/start", async (req, res) => {
//   try {
//     const { selectedCategory, selectedSkills } = req.body;

//     if (!selectedCategory && (!selectedSkills || selectedSkills.length === 0)) {
//       return res.status(400).json({ error: "Please provide a category or skills" });
//     }

//     const categoryText = selectedCategory
//       ? `${selectedCategory} interview`
//       : "general interview";

//     const skillsText =
//       selectedSkills && selectedSkills.length > 0
//         ? `focused on ${selectedSkills.join(", ")}`
//         : "based on general interview topics";

//     const prompt = `
//     You are an expert AI interviewer conducting a ${categoryText}.
//     Start the interview in a professional but friendly tone.
//     Ask the first question ${skillsText}.
//     Avoid greetings — start directly with the question.
//     `;

//     const result = await model.generateContent(prompt);
//     const question = result.response.text().trim();
         
//     // console.log("✅ Generated first question:", question);
//     res.json({ question });
//   } catch (error) {
//     console.error("❌ Error in /api/interview/start:", error.message);
//     res.status(500).json({ error: "Failed to generate interview question" });
//   }
// });

// /**
//  * ✅ Route 2: Next Question + Feedback
//  */
// app.post("/api/interview/next", async (req, res) => {

//   try {
//     const { question, answer, selectedCategory, selectedSkills } = req.body;

//     if (!question || !answer) {
//       return res.status(400).json({ error: "Missing question or answer" });
//     }

//     const categoryText = selectedCategory
//       ? `${selectedCategory} interview`
//       : "general interview";

//     const skillsText =
//       selectedSkills && selectedSkills.length > 0
//         ? `related to ${selectedSkills.join(", ")}`
//         : "based on general knowledge or communication";

//     const prompt = `
//     You are an AI interviewer conducting a ${categoryText}.
//     The candidate has skills ${skillsText}.
//     The last question was: "${question}"
//     The candidate answered: "${answer}"

//     Your task:
//     1. Give short, honest feedback (1–2 sentences).
//     2. Ask the next question naturally.

//     Return ONLY JSON:
//     {
//       "feedback": "Your feedback here.",
//       "nextQuestion": "Next interview question here."
//     }
//     `;

//     const result = await model.generateContent(prompt);
//     const text = result.response.text();

//     const jsonMatch = text.match(/{[\s\S]*}/);
//     let aiResponse;

//     try {
//       aiResponse = jsonMatch ? JSON.parse(jsonMatch[0]) : null;
//     } catch {
//       aiResponse = { feedback: "Could not parse AI feedback.", nextQuestion: "" };
//     }

//     if (!aiResponse.nextQuestion) {
//       aiResponse.nextQuestion = "Let's continue — tell me about a challenge you’ve solved recently.";
//     }

//     res.json(aiResponse);
//     console.log(aiResponse);
//   } catch (error) {
//     console.error("❌ Error in /api/interview/next:", error.message);
//     res.status(500).json({ error: "Failed to process interview flow" });
//   }
// });

// // 🌐 Default route
// app.get("/", (req, res) => {
//   res.send("🎯 Free AI Interview Backend (Gemini) Running Successfully!");
// });

// // 🔍 List available models


// // 🚀 Start server
// app.listen(PORT, () => {
//   console.log(`✅ Server running on port ${PORT}`);
// });

