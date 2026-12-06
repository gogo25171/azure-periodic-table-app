FROM node:22-alpine AS development

# Set the working directory inside the container
WORKDIR /usr/src/app

# Copy package.json and yarn.lock to the container's working directory
COPY package.json yarn.lock ./

# Install Node.js dependencies using Yarn
RUN yarn install --frozen-lockfile

# Copy the rest of the application code to the container's working directory
COPY . .

EXPOSE 3000
CMD ["yarn", "dev", "--hostname", "0.0.0.0"]

FROM development AS production
RUN yarn verify && yarn build

# Define the command to start your Node.js application using Yarn
CMD ["yarn", "start"]
