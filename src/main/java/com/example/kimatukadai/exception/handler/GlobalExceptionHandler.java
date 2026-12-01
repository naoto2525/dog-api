package com.example.kimatukadai.exception.handler;

import com.example.kimatukadai.exception.DogArgumentNotValidException;
import com.example.kimatukadai.exception.DogNotFoundException;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

@RestControllerAdvice
public class GlobalExceptionHandler {

    @ExceptionHandler(DogNotFoundException.class)
    public ResponseEntity<String> handleDogNotFoundException(DogNotFoundException e) {
        return new ResponseEntity<>(e.getMessage(), HttpStatus.NOT_FOUND);
//        return ResponseEntity.notFound().build();
    }


    @ExceptionHandler(DogArgumentNotValidException.class)
    public ResponseEntity<String> handleDogNotFoundException(DogNotFoundException e, HttpServletRequest request) {
        return ResponseEntity.badRequest().body(e.getMessage());
    }

}
