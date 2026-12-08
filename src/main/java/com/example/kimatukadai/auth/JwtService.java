package com.example.kimatukadai.auth;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import javax.crypto.SecretKey;
import java.util.Base64;
import java.util.Date;

@Service
public class JwtService {

    @Value("${jwt.secret}")
    private String secret;

    @Value("${jwt.expiration}")
    private long expiration;

    //秘密鍵を生成している
    private SecretKey getSingingkey() {
        byte[] decodedKey = Base64.getDecoder().decode(secret);
        return Keys.hmacShaKeyFor(decodedKey);
    }


    //JWTトークンを生成するメソッド
    public String generateToken(String username){
        return Jwts.builder()
                .subject(username)
                .issuedAt(new Date())
                .expiration(new Date(System.currentTimeMillis() + expiration))
                .signWith(getSingingkey(), Jwts.SIG.HS256)
                .compact();

    }

    //JWTトークンをパースしてクレームを取得
    private Claims getClaimsFromToken(String token){
    return Jwts.parser()
            .verifyWith(getSingingkey())
            .build()
            .parseSignedClaims(token)
            .getPayload();
    }

    //JWTトークンからユーザ名を取得
    public String getUsernameFromToken(String token){
        return getClaimsFromToken(token).getSubject();
    }


    //JWTトークンから有効期限を取得
    public Date getExpirationDateFromToken(String token){
        return getClaimsFromToken(token).getExpiration();
    }

    //トークンの有効期限をチェック
    public Boolean isTokenExpired(String token){
        Date expiration = getExpirationDateFromToken(token);
        return expiration.before(new Date());
    }

    //トークンの検証
    public Boolean validateToken(String token, String username){
        String tokenUsername = getUsernameFromToken(token);
        return (tokenUsername.equals(username) && !isTokenExpired(token));
    }


}

